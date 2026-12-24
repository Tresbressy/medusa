# Putting the website on Cloudflare Pages

Cloudflare Pages builds the site from this repository and publishes it on every push to `main`. It needs no token in GitHub.

1. In the Cloudflare dashboard, open **Workers & Pages**, choose **Create**, then **Pages**, then **Connect to Git**, and pick `Tresbressy/medusa`.
2. Fill in the build settings:

   | Setting | Value |
   | --- | --- |
   | Production branch | `main` |
   | Root directory | `website` |
   | Build command | `npm run pages` |
   | Build output directory | `dist` |

3. Choose **Save and Deploy**. Then open the address Cloudflare gives you and check the home page, `/privacy` and `/terms`.

`npm run pages` writes the same pages and security headers that `server.mjs` serves. Pull requests get a preview address of their own.

The installer and the phone app aren't in Git, so their download buttons stay off until the site can find them. To offer them, put the files in `website/downloads` and deploy from your own computer: set `PAGES_DOWNLOAD_BASE` to the release that holds the installer, because Pages refuses files over 25 MiB, then run `npm run pages && npx wrangler pages deploy dist`.

## Before the first public release

`npm run pages:before-release` builds the same site without download buttons, without links to this repository while it is private, and without the code signing policy, which is still a draft. The privacy and terms pages say that a contact address will follow. In the Cloudflare dashboard, upload what it writes to `dist` as a new deployment. It needs no access to GitHub. After the release, use `npm run pages`.
