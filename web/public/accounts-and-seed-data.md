# SlotNova accounts and seed data

Use **Create account** when a business needs its own booking page. Use **Add member** when someone needs to sign in to an existing business. Use **Imports** to load starter data into either a new or an existing workspace.

The example below sets up Dr Ayesha with weekday hours and two services. You can reuse the same steps for any business.

## Create a business account

1. Open the [SlotNova dashboard](https://slotnova.vercel.app/admin). If you are already signed in, open a private browser window or choose **Sign out** from the account menu.
2. Select **Create account**. Enter the business name, for example `Dr Ayesha's Clinic`.
3. For **Booking page address**, enter only the last part of the URL, for example `dr-ayesha`. Use 3–60 lowercase letters, numbers or hyphens. Start and end with a letter or number.
4. Enter an unused email address you control and a password of 10–200 characters. Choose **Create workspace**. Complete email verification if prompted.
5. In **Business profile**, set the main branch to **Asia/Karachi**, currency **PKR**, and opening hours **Monday to Friday, 09:00–17:00**. Save the changes.

Each business needs a unique email and booking address. After publication, this example's customer link will be `https://slotnova.vercel.app/book/dr-ayesha`.

## Add a login to an existing business

Sign in as the owner and open **Access & activity → Add member**. Enter the person's unused email and, for local accounts, an initial password of at least 10 characters. Choose **staff**, **reception**, or **manager**. Assign at least one branch for staff and reception. Managers have access across branches. Select **Add member** and check the **Workspace access** list.

A login gives someone dashboard access. To let customers book that person, also add them in **Staff & hours** or import their staff record below. A provider who only needs to appear on the booking page can have a staff record alone.

## Seed a workspace with CSV files

Sign in as the owner or manager of the business you want to update. Confirm the business name in **Business profile**. These examples use the default branch ID `main`. If you use another branch, substitute its ID in all three files.

Copy each block into a separate UTF-8 CSV file, including the header. In **Imports**, select the matching **Import type**, choose the file and click **Preview import**. Review each row, correct errors and click **Apply reviewed changes** before uploading the next file.

**Check every update before applying it.** Matching staff and service IDs update existing records. Use new IDs to add records. Saving schedule changes for existing staff can affect the live calendar immediately.

### 1. Import staff.csv

Choose `staff`. The ID `ayesha` connects this provider to the schedules and services below.

```csv
id,name,branches,calendar_id
ayesha,Dr Ayesha,main,
```

### 2. Import schedules.csv

Choose `schedules`. Monday is `0` and Sunday is `6`. Times use the branch's local clock. Use `shifts` for working hours and `breaks` for breaks.

```csv
staff,branch,day,start,end,kind
ayesha,main,0,09:00,17:00,shifts
ayesha,main,1,09:00,17:00,shifts
ayesha,main,2,09:00,17:00,shifts
ayesha,main,3,09:00,17:00,shifts
ayesha,main,4,09:00,17:00,shifts
```

A schedule row matches by staff, branch, day, start time and kind. Changing the start time creates another row. To move an existing shift, edit it in **Staff & hours**.

### 3. Import services.csv

Choose `services`. Prices use the branch currency. Duration, preparation and cleanup are in minutes.

```csv
id,name,urdu,aliases,description,price,starting_price,duration,prep,cleanup,branches,staff,resource
initial-visit,General consultation,,,,1500,false,30,0,0,main,ayesha,
follow-up,Follow-up visit,,,,800,false,15,0,0,main,ayesha,
```

To add another provider, give them a unique staff ID and shifts first. To assign both providers to a service, use their IDs separated by a pipe, for example `ayesha|omar`. For more rows, use **Download CSV template** in **Imports**.

## Preview and publish

1. Review **Staff & hours** and **Service menu**. Add common questions and answers in **Knowledge** if needed.
2. Open the account menu in the top right and choose **Preview page**. Select **Book**, choose a service and check a future weekday. Preview confirmations simulate bookings.
3. Choose **Publish page → Publish changes** from the dashboard. Open **Live booking page** in a private window and check the prices and available times. If there are no slots, check that opening hours and staff shifts overlap at the service's branch.
4. To enable Gemini voice calls, open **Agent & channels → Test Gemini voice call** when available. Test the languages, interruptions and booking confirmation, then end the call and approve the tested voice. Check **AI voice call** on the live page.

For another independent business, repeat the account steps with a fresh email and booking address. Staff and service IDs are scoped to the workspace, so you can reuse the CSV templates across businesses.

## Run the built-in demo seeds from PowerShell

Use these commands when you have the SlotNova project and its Python environment installed. Each command creates and publishes a specific demo on its first run. **Check the database target first.** The script uses the API's database settings. A hosted production database makes the demo live immediately.

From the project root, run this check to display the database host, database name and authentication mode without printing credentials.

```powershell
Set-Location .\api
..\.venv\Scripts\python.exe -c "from app.db import database_url; from urllib.parse import urlsplit; import os; u=urlsplit(database_url); print(u.hostname, u.path, os.getenv('AUTH_MODE', 'local'))"
```

Choose one command below from the same `api` directory.

### Dr Sana's clinic

```powershell
..\.venv\Scripts\python.exe -m app.seed_doctor
```

This seed uses local sign-in and prompts for the initial password unless `SEED_DOCTOR_PASSWORD` is set. It creates one provider, weekday shifts and a consultation at `/book/dr-sana`. The script prints the owner email.

### Salon demo with a sample booking

```powershell
..\.venv\Scripts\python.exe -m app.seed
```

This creates `/book/salon-demo` with two providers, three services, FAQs, a sample appointment and a callback. The sample appointment skips outbound delivery. Local sign-in prints a generated password once. For Supabase sign-in, set `SEED_OWNER_EMAIL` to an unused verified address before running the command.

Running either seed again preserves that demo's existing data and password. To add services or providers to an account you already created, use **Imports** in that workspace.
