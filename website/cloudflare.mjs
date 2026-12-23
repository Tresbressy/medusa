import { aliases, domainName } from './domain.mjs';
import { isIP } from 'node:net';

export async function provision(env, apply = false, request = fetch) {
  const { CF_ZONE_ID: id, CF_API_TOKEN: token, MAIL_DESTINATION: inbox } = env;
  const domain = domainName(env.SITE_DOMAIN || '');
  const target = domainName(env.ORIGIN_HOST || '');
  if (!token || !/^[a-f0-9]{32}$/i.test(id) || !inbox?.includes('@') || isIP(target) ||
      target === domain || target.endsWith('.' + domain)) throw Error('Check Cloudflare configuration');
  const zone = '/zones/' + id;
  async function api(path, body) {
    const response = await request('https://api.cloudflare.com/client/v4' + path, {
      method: body ? 'POST' : 'GET', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      redirect: 'error', body: JSON.stringify(body)
    });
    const data = await response.json();
    if (!response.ok || !data.success || data.result_info?.total_pages > 1)
      throw Error('Cloudflare request failed or returned multiple pages at ' + path.split('?')[0]);
    return data.result;
  }
  const current = await api(zone);
  if (current.name !== domain || current.status !== 'active') throw Error('Expected active zone for ' + domain);
  const rules = zone + '/email/routing/rules';
  const dns = zone + '/dns_records';
  const [routing, addresses, existing, https, tls] = await Promise.all([
    api(zone + '/email/routing'), api('/accounts/' + current.account.id + '/email/routing/addresses?per_page=50'),
    api(rules + '?per_page=50'), api(zone + '/settings/always_use_https'), api(zone + '/settings/ssl')
  ]);
  if (!routing.enabled || !addresses.some(a => a.email === inbox && a.verified))
    throw Error('Enable Email Routing and verify the destination first');
  if (https.value !== 'on' || tls.value !== 'strict') throw Error('Enable Always Use HTTPS and Full (strict) first');
  const changes = [];
  for (const name of [domain, 'www.' + domain, 'download.' + domain]) {
    const records = (await api(dns + '?name=' + name)).filter(r => ['A','AAAA','CNAME'].includes(r.type));
    if (!records.length) changes.push([dns, { type: 'CNAME', name, content: target, proxied: true, ttl: 1 }]);
    else if (records.some(r => r.type !== 'CNAME' || r.content !== target || !r.proxied))
      throw Error('Existing DNS conflict for ' + name);
  }
  for (const alias of aliases) {
    const address = alias + '@' + domain;
    const rule = existing.find(r => r.matchers.some(m => m.value?.toLowerCase() === address));
    if (!rule) changes.push([rules, { name: 'Medusa ' + alias, enabled: true,
      matchers: [{ field: 'to', type: 'literal', value: address }], actions: [{ type: 'forward', value: [inbox] }] }]);
    else if (!rule.enabled || rule.actions.length !== 1 || rule.actions[0].type !== 'forward' ||
      rule.actions[0].value?.length !== 1 || rule.actions[0].value[0] !== inbox)
      throw Error('Existing mail conflict for ' + address);
  }
  if (apply) for (const [path, body] of changes) await api(path, body);
  return changes.map(([, body]) => body.name);
}

if (import.meta.main) {
  const apply = process.argv.includes('--apply');
  console.log(apply ? 'Created' : 'Would create', await provision(process.env, apply));
}
