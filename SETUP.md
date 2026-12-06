# Setting up the print orders

You do this once. It takes about 15 minutes. Afterwards, new packs reach the website automatically.

```
catalogue.json (this repo) ──► the order page (website) ──► Apps Script web app ──► Google Sheet "Orders"
        │                              ▲                          ▲   │
        │                              └── settings.json ◄────────┼───┘ written on every admin save (GitHub token)
        └── copied every hour into the sheet's Catalogue tab ─────┘ (orders are checked and priced against it)
```

Every order goes into the **Orders** tab, one row per pack.

## 1. Turn on the website (GitHub Pages)

1. Open <https://github.com/nurmdabd/study-notes/settings/pages>.
2. Under **Build and deployment**, set **Source** to *Deploy from a branch*, **Branch** to `main` and the folder to `/ (root)`, then **Save**.
3. After a minute or two the site is live at <https://nurmdabd.github.io/study-notes/>.
4. Check that <https://nurmdabd.github.io/study-notes/catalogue.json> opens. The Apps Script reads that address.

## 2. Make the order sheet and the script

1. Go to <https://sheets.new> and name the new spreadsheet **Print orders**.
2. Open **Extensions → Apps Script**.
3. Delete what is in `Code.gs`, paste the whole of [`apps-script/Code.gs`](apps-script/Code.gs) and press **Save** (💾).
4. In the toolbar's function list choose **setup**, then press **Run**.
   - Google asks for permission: **Review permissions → your account → Advanced → Go to (unsafe) → Allow**. ("Unsafe" only means Google has not reviewed your own script.)
   - The script asks to: manage your spreadsheets, connect to an external service (to read `catalogue.json`), send email as you (the new-order emails), and run when you're not there (the hourly copy of the catalogue).
5. When it finishes, the **Execution log** shows your admin key.

`setup` makes:

| Tab | What it is |
|---|---|
| **Orders** | Every order, one row per pack: the print type, copies, price, phone numbers, payment and a **Status** dropdown (New → Price sent → Paid → Printed → Delivered, or Cancelled), each status with its own colour. |
| **Summary** | What to print (copies of each pack and print type still to print), copies by department and batch, and the number of order lines per status. |
| **Catalogue** | The packs, copied from the website every hour. |
| **Settings** | Prices and order options; change them on the admin page. |

## 3. Turn on the web orders (deploy the web app)

1. In the Apps Script editor: **Deploy → New deployment**.
2. Press the gear next to *Select type* and choose **Web app**.
3. Set **Execute as** to *Me* and **Who has access** to *Anyone*, then **Deploy**.
4. Copy the **Web app URL**, which ends in `/exec`. Open it once in a browser: it should show `{"ok":true,...}`.
5. Send me (Claude) the web app URL. I put it in `catalogue.json` (`order_endpoint`), and the page's **Send order** button appears.

## 4. Make the page load fast (GitHub token, once)

The order page needs your settings (order, hidden packs, prices). Asking the Apps Script for them takes 2–5 seconds, because Google wakes the script first. With a GitHub token, every save on the admin page (and the hourly sync) also writes them to `settings.json` on the website, and the page loads that in a fraction of a second.

1. Open <https://github.com/settings/personal-access-tokens/new> (Settings → Developer settings → Personal access tokens → **Fine-grained tokens** → Generate new token).
2. **Token name:** `study-notes settings`. **Expiration:** the longest offered (GitHub emails you before it runs out; then make a new one and replace it in step 4).
3. **Repository access:** *Only select repositories* → `nurmdabd/study-notes`. **Permissions → Contents:** *Read and write* (if clicking it in the menu does nothing, use ↓ and Enter, or remove Contents and add it again). Then **Generate token** and copy it (it is shown once).
4. In the Apps Script editor: ⚙ **Project Settings** → **Script properties** → **Add script property**: name `GITHUB_TOKEN`, value the token → **Save script properties**.
5. Back in the editor, run **publishSettingsNow**. The Execution log says `settings.json: published`, and a commit "Settings from the admin page" appears in the repo.

After this, a save on the admin page reaches the page within about a minute (the time GitHub takes to republish the site). The token can only change this one repository; it is stored in the script's properties, never in the repo.

## 5. Keep the report form's paper list up to date (once)

The "Report a mistake" form's **Which paper?** list can follow the website by itself: the script rebuilds it from `catalogue.json` with only the papers the website shows, in the admin page's order (each subject's question analysis, then its papers newest first, a Bangla pack after its paper, "Other" last). It runs with the hourly sync and after every save on the admin page, and touches the form only when the list has changed. The other questions of the form are never changed.

1. Open the form in edit mode (forms.google.com, the pencil view). Its address is `https://docs.google.com/forms/d/<ID>/edit`; copy the long `<ID>` (not the `/d/e/…/viewform` link that people fill in).
2. In the Apps Script editor: ⚙ **Project Settings** → **Script properties** → **Add script property**: name `REPORT_FORM_ID`, value the ID → **Save script properties**. The form must belong to the same Google account as the script (or be shared with it as an editor).
3. Back in the editor, run **syncReportFormNow**. Google asks once for permission to manage your forms. The Execution log then says `Report form: updated`, and the form's list shows every paper on the website.

**The form's wording** (title, description and the screenshot question) is set once by **updateReportFormText** from `REPORT_TEXT` in `Code.gs`. It writes plain text only, so a link in the description (the WhatsApp number) is added by hand in the form editor afterwards; running updateReportFormText again removes it.

After this, a new paper appears in the form when you tick it on the admin page and save (the admin page says "The report form's paper list was updated too"); a paper you hide leaves the list. Reports already sent keep the paper name they were sent with.

## 6. Let ticked papers reach the website (once)

The repo is public, so it holds only the PDFs you have ticked on the admin page. Every PDF is also kept, locked with a
key, in the release `site-files`. When you tick a paper and Save, a GitHub Action unlocks its PDF with the key and adds
it to the site (it shows a minute or two later); when you untick one, the Action removes the PDF and restarts the
repo's history so no copy is left. The Action needs the key once, as a repository secret. On the laptop, run:

```
gh secret set SITE_KEY -R nurmdabd/study-notes < ~/.config/study-notes/site-key
```

Keep `~/.config/study-notes/site-key` safe (`publish.py` uses it too). If it is ever lost, make a new one
(`openssl rand -base64 48 > ~/.config/study-notes/site-key`), set the secret again, and republish every file
(delete the `site-files` release, then run `publish.py` after removing `"sha"` from the items).

## Updating the script

When `apps-script/Code.gs` changes:

1. In the Apps Script editor, replace all of `Code.gs` with the new file and **Save**.
2. Run **upgrade** when the change notes say so (it is safe to run any time). It brings the Orders, Summary and Settings tabs up to date and shows the admin key.
3. **Deploy → Manage deployments → ✏️ (edit) → Version: New version → Deploy.** The web app URL stays the same; a *New deployment* would get a new one.

**Retiring the old Google Form** (once, for a sheet set up while the script still made a form): after updating the script, run **removeForm**. It stops the form's trigger, unlinks the form from the sheet and moves it to Drive's trash (restorable for 30 days). Google asks once more for permission, this time to use Drive. Orders already in the sheet stay; the **Form Responses 1** tab stays too, and you can delete it.

## The admin page

<https://nurmdabd.github.io/study-notes/admin.html> sets the prices and order options:

- taking orders on or off
- the price note, and whether the page shows prices
- print types with a price per page each (black and white, colour, or a mix such as "Colour figures, rest B&W")
- binding options with their prices
- pickup and payment options, with the number for each mobile-banking method (for example bKash: 01XXXXXXXXX, personal, Send Money), shown on the page with the amount to send
- whether to ask for department and batch
- the order of the subjects, and which subjects and papers are shown (a hidden one is left off the page and can't be ordered)
- the order visitors see first: your order (suggested), by name, by code or by semester; visitors can change it with the Sort menu

An option you untick as *available* stays saved but is hidden. On saving, the order page shows the new settings within about a minute (the time GitHub takes to republish `settings.json`).

- It asks for the **admin key**: in the Apps Script editor run **showAdminKey** and copy the key from the Execution log. Keep it private; run **newAdminKey** to replace it.
- The key is stored only in the script's properties, never in this repo, and checked by the script on every load and save; `admin.html` itself is public but does nothing without it.
- After 10 wrong keys in 10 minutes the admin page is locked for 10 minutes.
- The settings are stored in the sheet's **Settings** tab (one row per setting, the value as JSON). Editing that tab by hand also works, but the admin page checks your input.

## Day to day

- Every order emails you, with the order ID, the packs and their prices. To stop the emails, set `NOTIFY_BY_EMAIL: false` at the top of the script.
- Move the **Status** along as the order goes. Every order from the page shows its order ID (SN-yymmdd-XXXX), and a student who also messages you on WhatsApp sends the same ID.
- **Summary → To print** tells you how many copies of each pack to print in one go.
- To filter by subject, department or batch without disturbing others: **Data → Create filter view** on Orders.

## Changing things

| To change | Do this |
|---|---|
| Add or update packs | I run `tools/publish.py` and push. The page updates at once, and the sheet's Catalogue tab within the hour (or run **syncNow**). A **new subject** or **new paper** stays hidden: on the admin page it is marked **New**; place it (↑ ↓ for subjects, ← → for papers), tick it and save. |
| Prices, print types, price note, binding, pickup or payment options, pausing orders, department and batch, subject order, hiding a subject or paper | The admin page. The page follows within about a minute. |
| WhatsApp number | `site.whatsapp` in `catalogue.json` (I can do it). |
| A pack replaced by a new version | I run `tools/publish.py` and push: the page count, the page's prices and the download change at once, the sheet's Catalogue tab within the hour (or run **syncNow**). Orders already placed keep the page count and price they were made with. |
