# Put the project on GitHub

For your own copy of the project, for example to deploy it. A **private** repository is the safer choice, because your settings and issues stay yours. Secrets do not belong in either kind.

1. Create an empty private repository at https://github.com/new. Do not add a README.
2. Extract the source archive and open PowerShell in that folder.
3. Run these one at a time. Use your own address in the fourth.

```powershell
git init -b main
```
```powershell
git add .
```
```powershell
git commit -m "Add VictorFlow"
```
```powershell
git remote add origin https://github.com/YOUR-NAME/victorflow.git
```
```powershell
git push -u origin main
```

Before you push, check that this prints nothing:

```powershell
git ls-files | Select-String -Pattern "(^|/)\.env$|\.data/|node_modules|\.dump$"
```

## Never upload

`.env`, the `.data` and `backups` folders, access tokens, app secrets. `.gitignore` already excludes them. If a secret was pushed, deleting the file is not enough: replace the secret.

## Automatic tests

`.github/workflows/ci.yml` runs all tests and builds the Docker image on every push to `main`. It needs no secrets. Private repositories have a monthly allowance of free minutes.
