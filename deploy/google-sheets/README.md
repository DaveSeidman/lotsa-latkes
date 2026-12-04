# Google Sheets vote storage

Apps Script can serve this small poll within Google's [service quotas](https://developers.google.com/apps-script/guides/services/quotas). The web app exposes aggregate counts and accepts anonymous ballots. A publicly viewable spreadsheet also exposes individual anonymous choices and their hashed anonymous ballot IDs. Keep public sharing view-only so visitors cannot alter votes.

1. Create a dedicated Google Sheet and copy the spreadsheet ID from its URL.
2. Create an Apps Script project from the Sheet or at [script.google.com](https://script.google.com/). Paste [Code.gs](Code.gs) into the editor. For a standalone script, add a script property named `BALLOTS_SHEET_ID` with the spreadsheet ID. A script bound to the sheet detects it during setup.
3. Run `setup` once to authorize spreadsheet access and create the `Ballots v3` tab.
4. [Deploy it as a web app](https://developers.google.com/apps-script/guides/web). Set **Execute as** to yourself and **Who has access** to **Anyone**. Copy the deployed HTTPS URL ending in `/exec`.
5. From the project folder, build with the endpoint and publish the new output to GitHub Pages.

   ```sh
   VITE_POLL_API_URL='https://script.google.com/macros/s/DEPLOYMENT_ID/exec' npm run build:pages
   ```

For GitHub Actions builds, set the repository variable `VITE_POLL_API_URL` to the deployment URL.

Verify that a fresh browser can submit and that the count appears from another browser. Existing device-only ballots stay on the devices where they were cast.
