# Backup and restore

Life Ledger saves local-only records automatically in the current browser profile. A complete backup lets you move those records to another phone, computer, browser, or installed PWA without creating an account.

## Create a complete backup

1. Open **Backup & restore** from the Personal Ledger area.
2. Keep **All history** selected.
3. Choose **Export backup**.
4. Save the `.json` file somewhere private and durable.

The file contains habits and their historical versions, check-ins, moods, journals, daily goals, weekly goals and outputs, and monthly reflections. All history also includes the ledger and any imported Insights card data. Keep the source files for Insights separately. The JSON has no photos, photo walls, insight pictures or quote pictures and music; for those, include photos (see below). It is readable JSON for portability, so anyone who receives the file can read its contents. Do not attach it to public issues or store it in an unencrypted public folder.

Day, week, and month exports remain available for analysis or selective transfer. They are partial backups rather than a complete replacement for your history.

### Back up photos and everything else

Choose **All history**, enable **Include photos**, and export. The one `.llmedia` file holds the records, every day photo, the three photo walls (pictures and videos), the insight originals and the opening quote's pictures and music. In the local editions every stored insight picture comes along, also one no record names any more, for example after **Clear this device**. Photo memories are kept in your private R2 bucket in the Cloudflare edition (the export downloads each file once), and on the device itself in the local web edition and the Mac app.

**One month** with **Include photos** still makes a smaller file: that month's records and its day photos, without walls, insight originals or quote media. Like every day, week or month export it has no health data, insights, long-range plans or app settings, but it does carry every habit with its earlier settings (check-ins only for the chosen dates), the goals, outputs and reviews of the weeks it touches, the reflections of those months, the yearly text of its year, and the Money accounts, categories, budgets, fixed items and settings.

Never in any file: AI service keys, addresses and models, the permission for automatic AI sorting, the cloud address, a running focus session, unsent drafts, choices that only change a view (account filter, year shown, Insights layout), and the recovery copies on this device (for undoing a restore, from sync conflicts and of earlier records). The CloudBase edition cannot export photo walls or insight originals at all.

A picture that the records refer to but that is really gone is counted: you are asked before the file is made, and the file notes how many are missing. Anything else (a file that cannot be read, no connection, an expired sign-in, a wall that has not synced) stops the export and makes no file. **Cancel export** stops a running one.

A browser first collects the file in a temporary space of its own, and deletes it five minutes after the download started, with **Clear this device** and on sign-out; one left behind by a closed window goes at the next export or start of the app. Where that space is not available or too small, the file is put together in memory; above about 300 MiB you are warned first. If that space fills up during a hosted export, the export starts over in memory and downloads the files again. The Mac app's local workspace writes straight to the file, one picture at a time.

Keep `.llmedia` files private. They are portable and intentionally readable by Life Ledger without a cloud-account dependency.

## Restore on another device

1. Open Life Ledger on the new device. If you plan to install it as a PWA, install it first and then open the installed app.
2. Open **Backup & restore** and choose **Choose backup file**.
3. Select the Life Ledger `.json` file.
4. Check the preview: backup type, number of habits, recorded days, and export time.
5. Choose **Restore this backup** and confirm.

A complete backup replaces the records in the current browser. A day, week, or month backup merges its records into the current history. In the ledger it only adds the missing entries, with the accounts and categories they need; it brings back no budgets, fixed items or ledger settings (a device without a ledger of its own takes all but the fixed items from the file). Before either operation, Life Ledger keeps the previous state as a safety copy in the same browser; **Undo last restore** restores it. It asks first: changes made since the restore that you can see on this device are undone too, except a name or photo you changed since then. Restoring, undoing and clearing load the page again when they are done.

In a synced edition a restore waits for a running sync and is not carried out when the sync does not end within ten seconds. The Mac app's cloud window also needs its server for it.

The importer validates the structure before changing anything and accepts both the current versioned backup format and JSON files exported by earlier beta releases. Files larger than 50 MB are rejected in the browser as a safety limit. Older versions of Life Ledger cannot open a file made by this one, so update the app on the other device first. A file from a newer version is refused and nothing is changed until the app here is updated.

For a `.llmedia` restore, use the same Import tab. Life Ledger first puts the photos back (into your own private R2 bucket in a Cloudflare deployment, or onto the device in the local editions) and writes the records last, so a restore that stops leaves your records as they were. Re-importing the same media backup is idempotent and does not duplicate photos. Photo walls and insight pictures in a file are restored too; pictures are only added, and one already there is never overwritten. A `.llmedia` file has no size limit. Mac app 3.3.10 and earlier reject media bundles larger than 160 MB.

When the disk is full, the Mac app says so and leaves the file you were replacing as it was (replacing a backup needs free space for the new file next to the old one). If the app is force-quit or the power fails during a save, a hidden `.life-ledger-backup-*.tmp` file can stay beside it; it is safe to delete.

A `.llmedia` file from the phone app can also contain the pictures and music of its opening quote. They are kept on this device only, apart from the photos of a day; an All history export with photos includes them, a monthly one does not. An app version from before this was added refuses such a file and changes nothing; update it first.

## What local-only means

- Records are separate for each device, browser, and browser profile.
- Opening the same URL on a phone and a computer does not synchronize them.
- Clearing site data, using private browsing, or losing the device can remove local records.
- Life Ledger asks supported browsers for persistent storage, but the browser makes the final decision.
- Keep more than one dated complete backup for important long-term records.

For live cross-device synchronization, deploy Life Ledger to your own Cloudflare or CloudBase account instead. Local backup and restore remains available in those deployments as an additional safeguard.

JSON and monthly exports made here do not include photo/video walls. **Clear this device** keeps your photos: day photos, photo walls and insight originals, and also the pictures and music of the opening quote. In a synced edition it only clears this device: the cloud copy comes back with the next sync, changes not uploaded yet are lost. A later export of all photos from this device includes what stayed. External site-data removal, device loss and browser profile removal still lose unexported wall media. Consecutive restores stop while an undo point exists. Undo archives post-restore edits locally in the same write as the replacement; when that write fails nothing changes. The five-snapshot archive is not included in portable backups and currently requires maintainer-assisted extraction before archive maintenance.
