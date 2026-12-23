# Your first Medusa task

The existing test passes even though an empty cart shows a blank label. Can you make the label useful and prove the new test would catch a regression?

## Start with a disposable project

You need Git and Node.js 22 or newer. The example runs offline without installing any packages. Running a coding agent in Medusa may require credentials or incur provider charges. You can also solve the task by hand.

Open PowerShell in this folder. These commands copy the example into a fresh local repository outside the Medusa checkout. They do not change your global Git settings.

```powershell
$sample = Join-Path $env:TEMP ("medusa-cart-" + [guid]::NewGuid())
New-Item -ItemType Directory -Path $sample | Out-Null
Copy-Item cart.mjs, cart.test.mjs, check.mjs, README.md -Destination $sample
Set-Location $sample
git init -b main
git add .
git -c user.name=Demo -c user.email=demo@example.invalid commit -m "Start cart example"
Get-Location
node --test
```

Expect one passing test. Run `node check.mjs` separately to see the missing behavior. It should report `Empty cart: ""` and fail until the task is complete.

## Try this goal in Medusa

Open the new folder printed by `Get-Location` in Medusa. Use a configured coding agent and paste this goal.

> Give me two tasks with separate files. In cart.mjs, make cartLabel([]) return exactly "Your cart is empty." and keep all non-empty labels unchanged. In cart.test.mjs, add a test for that exact empty-cart label and preserve the existing test. Change only those two files. Leave check.mjs untouched.

Review the plan and the resulting diff. Look for a test that compares the returned string with the exact message. If you approve the changes, merge them into the disposable repository before checking the result from your original PowerShell window.

## Verify the result

```powershell
node --test
node check.mjs
```

Expect both tests to pass and the independent check to print `All three cart labels match.` For a stronger check, temporarily remove the empty-cart behavior in the disposable copy. Both commands should now fail. Undo that edit and run them again.
