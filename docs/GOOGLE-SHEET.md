# The Google Sheet copy: setting it up

The app copies its records into two Google files about every 5 minutes (SRS SYS-05). These are the
Admin's steps. Do **staging first**, then production later with its own robot account and its own
two files. Everything here is free and Google asks for no card.

**Never put the key in a chat, a message, GitHub or an email.** It goes from Google straight into
Supabase, and nowhere else.

Use the **laptop** for all of it. One step at a time.

## Part 1. The robot account (once per project)

1. Laptop: open `console.cloud.google.com` and sign in with the Google account that will own the files.
   The first time, Google may ask you to accept its terms. Read them and decide that yourself.
2. At the top, click the project name, then **New project**. Name it `POS sheet staging`. Click **Create**,
   then choose it at the top.
3. In the search box at the top, type `Google Sheets API`. Open it. Click **Enable**.
4. In the search box, type `Service accounts`. Open it. Click **Create service account**.
5. Name: `pos-sheet`. Click **Create and continue**, then **Done**. Give it no roles.
6. The list now shows the robot's email. It ends in `.iam.gserviceaccount.com`. Copy it: you need it in
   Part 2. The email is not a secret.
7. Click the robot's email. Open **Keys**. Click **Add key**, **Create new key**, **JSON**, **Create**.
   A file is downloaded. This is the key.
8. Open the downloaded file with Notepad. Press Ctrl+A, then Ctrl+C.
9. Open the **staging** project in Supabase. Go to **Edge Functions**, then **Secrets**. Name:
   `GOOGLE_SHEETS_KEY`. Click in the value box and press Ctrl+V. Click **Save**.
10. Close Notepad. Delete the downloaded file, then empty the Recycle Bin. Copy any other word, so the
    key is no longer in the clipboard. Then press **Windows + V**: if the key is in that list, click
    **Clear all**.

## Part 2. The two files (again every January)

1. Laptop: open `drive.google.com`. Make a folder, for example `POS records`. **Never share this folder.**
   Open the folder and copy its link from the address bar. You need it in Part 3: the app opens this
   folder from **Settings**, **Google Sheet**. The link stays the same every year.
2. In the folder: **New**, **Google Sheets**, **Blank spreadsheet**. Name it `Store 2027`.
   On staging, name it `TEST Store 2027`, so it is never mixed up with the real one.
3. Make a second one. Name it `Private 2027` (staging: `TEST Private 2027`). It gets profit, costs, the
   drawer's details, utang and pay.
4. Type nothing in them. The app makes the tabs, and it refuses a file that is not empty.
5. Open `Store 2027`. Click **Share**. Paste the robot's email. Choose **Editor**. Turn off **Notify
   people**. Click **Share**.
6. Do the same in `Private 2027`.
7. If the Owner may see the records: share **only** the file `Store 2027` with them, as **Viewer**. Never
   the folder, and never the private file.

## Part 3. Connect them

1. Laptop: in Supabase, open the **staging** project, then **SQL Editor**.
2. Paste this line. Put each file's link between its quotes, **store file first**. Change the year when
   it is another year. Click **Run**. "Success" is right.

   ```sql
   select private.sheet_connect('main', 2027, 'LINK OF THE STORE FILE', 'LINK OF THE PRIVATE FILE');
   ```

   `same_file` means the two links are the same, or a file is already used. `invalid_input` means a link is
   not complete.

3. The first time only, start the timer. Put in the project's own address (**Project Settings**, **Data
   API**, **Project URL**):

   ```sql
   select private.sheet_start('https://PROJECT.supabase.co');
   ```

4. The first time only, put in the folder's link:

   ```sql
   select private.sheet_folder('main', 'LINK OF THE FOLDER');
   ```

5. Wait 6 minutes. Open `Store 2027`: it has 12 tabs, and `Private 2027` has 8. The days of this year come in two weeks at a time.
   A full year takes about 2 hours and 15 minutes. In the app, **Settings** now has the row
   **Google Sheet** with the time of the last update.

## New files in the middle of a year

An update of the app can add tabs or columns. The files of before then stop: nothing is written in them,
and the app says **Google Sheet stopped updating**. This is right, and nothing is lost. The first time is
the update that brings everything of the CSV files (20 tabs in all), and the second is the one that folds
the months. On staging:

1. Laptop: open `drive.google.com` and the folder of the files. Rename the two old files: put `OLD` in
   front of their names.
2. Do Part 2, steps 2 to 6: two new empty files, `TEST Store 2027` and `TEST Private 2027`, both shared
   with the robot's email as **Editor**.
3. In Supabase, open the **staging** project, then **SQL Editor**. Paste this line, put each new file's link
   between its quotes, **store file first**, and click **Run**:

   ```sql
   select private.sheet_connect('main', 2027, 'LINK OF THE STORE FILE', 'LINK OF THE PRIVATE FILE');
   ```

4. Wait 6 minutes. The store file has 12 tabs and the private file has 8. The app writes the whole year
   again by itself. The timer and the folder stay as they are: no Part 3, steps 3 and 4.
5. When the new files are right, move the two old files to the trash.

## Looking at it

- The long lists are in months. Each month has one line on light blue, with its name and totals. Press the
  **+** beside it to open the month and the **−** to close it. The month of now is open. When a new month
  starts, the app closes the old one, once. After that it stays as you leave it.
- When you press **+** or **−**, Google asks "Edit anyway?". Press **OK**: no record changes.
- **Somebody who may only view cannot open a closed month in the phone app.** An editor can. What an
  editor opens in the file stays open.
- **Refunded** is empty on a month's line in **Sales**: the tab **By month** has the month's refunds.
- **Do not sort, move or delete lines, and do not rename tabs.** Each row has its own number. To sort, use
  **Data**, **Filter views**, or make a copy of the file (**File**, **Make a copy**).
- What you type in a tab may be written over. Make your own notes in a copy.
- It is a copy to read, not a backup.
- You may make a column wider: the app sets the widths once and then leaves them.

## When it stopped

**Settings** then shows **Google Sheet stopped updating**: there was no good update for an hour. In
January it can also say **Google Sheet needs its 2028 files**: do Part 2, then Part 3, step 2.

The app keeps every row until Google takes it, so nothing is lost. See why:

```sql
select f.year, h.kind, h.good_at, h.problem from private.sheet_health h join private.sheet_files f on f.id = h.file_id;
```

| `problem`     | What happened                                    | What to do                                                                             |
| ------------- | ------------------------------------------------ | -------------------------------------------------------------------------------------- |
| (empty)       | The last try was fine                            | Nothing. If `good_at` is over an hour old, the timer is not running: do Part 3, step 3 |
| `lines_moved` | A tab was sorted, or a line was added or deleted | In the file: **File**, **Version history**, go back to before the change               |
| `old_form`    | The file is from before the months fold          | **New files in the middle of a year**, above                                           |
| `tab_renamed` | A tab has another name                           | Give it its old name                                                                   |
| `tab_missing` | A tab was deleted, or the app has new tabs       | **Version history**, go back to before. After an update: **New files**, above          |
| `no_access`   | The robot was removed from the file              | Share the file with the robot's email again, as **Editor**                             |
| `not_found`   | The file was deleted for good                    | Make a new empty file for both, then Part 2 and Part 3, step 2                         |
| `not_empty`   | A new file had something in it                   | Empty it, with one tab only                                                            |
| `api_off`     | The Google Sheets API is off                     | Part 1, step 3                                                                         |
| `no_key`      | No key in Supabase                               | Part 1, steps 7 to 10                                                                  |
| `key_refused` | The key is wrong or was deleted at Google        | Part 1, steps 7 to 10                                                                  |
| `google_down` | Google is busy or down                           | Wait: it tries again every 5 minutes                                                   |
| `refused`     | Google did not accept something else             | Tell the developer. First check that the file is a Google Sheet, not an Excel file     |
| `app_error`   | A fault on the app's own side                    | Tell the developer                                                                     |

It goes on by itself within about 5 minutes after the cause is gone. If going back to an older version is
not possible, make two new empty files and connect those: everything of the year is written again.

If the key may have been seen by somebody: at Google open the robot's **Keys**, delete the old key, then
do Part 1, steps 7 to 10 again.

To stop the copy: `select private.sheet_stop();`
