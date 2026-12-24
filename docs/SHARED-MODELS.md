# Shared models

Medusa can run a worker on an open model that someone shares with you. There are two ways, both on the **Accounts** page under **Shared models**. Either one adds the **Open model** provider, which is the Codex CLI pointed at that model, so install the Codex CLI first. You don't need an OpenAI account for it.

One shared model is connected at a time. Connecting another replaces it.

## Share my GPU

Your friends run models from the Ollama on your PC.

You need:

- [Ollama](https://ollama.com) 0.13.3 or newer, with a model that can use tools, such as `gpt-oss:20b` or `qwen3-coder:30b`.
- A context length of at least 64k tokens in Ollama's settings. Ollama starts at 4k on graphics cards with under 24 GB, which is too short for a coding agent.
- [Tailscale](https://tailscale.com) on both PCs, in the same tailnet, or with your PC [shared](https://tailscale.com/kb/1084/sharing) with your friend.

Then:

1. Turn on **Share my GPU** and tick the models friends may use.
2. Type your friend's name, choose how many requests a day they get, and select **Invite**.
3. Send them the invite privately. It is shown once. They paste it under **Use a model shared with you**.

An agent sends one request for each step it takes, so one task can use 20 to 100 requests.

If Windows asks whether Medusa may use the network, allow it on private networks. If your friend still can't connect, allow port 47822 for Medusa in Windows Firewall on the Tailscale network.

What friends can and can't do:

- They can see the models you ticked and ask them, one request at a time. If someone else's request is running, theirs waits.
- They can't reach Ollama itself, so they can't download, delete or list your other models. Ollama's cloud models are never offered, since those would use your Ollama account.
- **Remove** stops a friend at once, including a request that is running.
- Medusa listens only on your PC's Tailscale address (port 47822), and only answers Tailscale addresses.
- Nothing your friend sends is stored. While it runs, it is in your PC's memory, so a friend's code is visible to you if you go looking. The same goes for you when you use a friend's PC.

## Team key pool

A team's owner pays for one OpenRouter account and gives each member a key with a monthly limit in dollars.

1. Make a [management key](https://openrouter.ai/settings/management-keys) on OpenRouter. It can create and remove keys, and can't run models.
2. In your team's project, open **Accounts**, paste it under **Team key pool** and select **Save**.
3. Name the model, set the limit and select **Give a key** next to a member. Send them the invite. They paste it under **Use a model shared with you**, with the team's project open.

How it is kept safe:

- OpenRouter enforces the limit, which resets at midnight UTC on the first of the month.
- The invite is sealed to that member's team key, so it is useless to anyone else who sees it. Medusa opens it only if your team's owner made it.
- The owner's PC keeps the management key and each member's key ID, encrypted by Windows, and never the members' keys.
- **Take away** deletes the key on OpenRouter, so it stops at once. Someone who leaves the team stays on the list until you do this.

Your code goes to OpenRouter and to the company that hosts the model you name.
