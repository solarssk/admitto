# Erasure and files in storage

This page explains which uploaded and generated files an erasure or a removal can leave behind, and which step deletes each kind and when. Developers who change export, import, retention or event deletion code should read it. Auditors can use it to check how long a file with personal data can stay in storage, and what no step covers.

Read this page when you:

- add a feature that stores a file for an event
- change the export worker, the import enqueue, the retention job or `deleteEvent`
- need to know how long a copy of an attendee list can survive an erasure

[Back to the overview](../attendee-erasure.md)

## Files left in storage

Export and import jobs leave files that hold attendee data. Erasure and removal invalidate exports at once, and five steps delete the files afterwards.

### Exports are invalidated first

Erasure and removal block downloads of existing exports before any file is deleted.

- They logically invalidate every existing export of the event inside their database transaction (`invalidateEventExports`, called by `scrubAttendeeTraces`).
- The `result_json.invalidated` marker blocks download with `404 not_ready`, independently of physical deletion.
- Completed jobs keep their status, counts and file key. The key is cleared only after deletion succeeds, so cleanup remains retryable.
- A download checks again after storage IO, to detect invalidation during the read. A response that was already handed out cannot be recalled.
- The API, bulk actions and the CLI share this contract.
- Jobs created after the commit remain available. A repeated erasure that changes nobody leaves them alone.

### Which files are left

Two kinds of job leave a file in storage that holds attendees:

- An **export**: the CSV, XLSX or PDF of the attendee list (`AdminJob` of type `export`, the file at `storage_key`).
- An **import**: the staged CSV of an `import_commit` job. A commit that works deletes it at once, so what stays is the CSV of a job that failed or whose cleanup failed.

Both are copies of personal data that nothing reads once the job is done. The job row itself (counts, filename) is history. So only the file goes, and `storage_key` is cleared ([`purgeJobFiles.ts`](../../../packages/storage/src/gc/purgeJobFiles.ts)).

A file has a life: it is written, then named on its job row (`storage_key`), then deleted. A file can be left with nobody who knows it at three moments:

- written but not yet named
- named by a row that is then deleted
- deleted by a step that fails

The next two sections cover these moments: [writing](#writing-a-file-is-never-left-unnamed) and [deleting](#deleting-who-removes-a-file-and-when).

### Writing: a file is never left unnamed

The export worker and the import enqueue each make sure that a written file gets named, or is taken back.

**The export worker** (`drain-export-jobs.ts`) stores the file first and names it on the job afterwards. What makes sure of it:

- It records the key only on a job that is **still running** (`status: "running"` is in the `where` of the update).
- If recording fails, the worker takes the file back (`takeBackStoredFile`). Recording can fail in three cases:
  - the row is gone (the event was deleted meanwhile)
  - the row was closed meanwhile (an erasure stopped the job, or it was reclaimed as stale)
  - the write failed
- If even that delete fails, nothing else knows of the file. So its key goes to stdout (`export_file_left_in_storage`, which is what Docker keeps; the System logs buffer lives in memory). When the row is still there, the key goes onto the row too, where the retention run of finished jobs tries again.
- The export is requested under the queue lock of the event (see the queue lock in [step 2](#2-the-erasures-own-transaction)).
- Marking a job failed does the same check. So a job that something else closed keeps its own error, and a row that is gone no longer aborts the rest of the queue.

**The import enqueue** (`import-api-routes.ts`) stages the CSV first and creates the job afterwards. What makes sure of it:

- The job is created under the queue lock of the event ([step 2](#2-the-erasures-own-transaction)). So a job that is queued while an erasure is open waits for it, and starts from the list as it is afterwards.
- If the job cannot be created, the staged file is deleted at once. If that delete fails too, its key goes to stdout (`Import staged file left in storage`).

**The local storage adapter** also removes the partial file of a write that fails half way (a full disk). So `put` never leaves a truncated file at a key nobody received.

**A process killed between writing a file and recording it** still leaves a file that no row names. That covers an export file before its key is on the job, and the staged CSV of an import before its job exists.

- The export's job is failed as stale, and nothing in storage points at the file.
- A delete that failed after its row was gone leaves such a file too (`export_file_left_in_storage` with no row left, `Import staged file left in storage`, `event_job_files_purge_incomplete`).
- The purge of finished jobs, the purge after an erasure and the event deletion all find a file through a row, so none of them can reach it. The sweep of unnamed files does ([step 4](#4-the-sweep-of-unnamed-files)).
- The sweep deletes such a file once it is a day old. So a person who is erased while it exists stays in it until that run. That is about two days after the process was killed (a day of grace, then the next daily run), as long as the daily run succeeds. A failed or missed run leaves the file for the next one.
- The erasure cannot do better: an unnamed file can be the staged CSV of an import that is queued behind the erasure and still needs it.

### Deleting: who removes a file, and when

Five steps delete job files: the purge after an erasure, the stop inside the erasure's transaction, the retention job, the sweep of unnamed files, and the deletion of an event.

#### 1. After an erasure or a removal commits

This step deletes the export files and the finished imports' staged CSVs that the erasure saw. `purgeEventJobFilesBestEffort` ([`purge-export-files.ts`](../../../apps/web/src/admin/purge-export-files.ts)) runs when at least one attendee was erased or removed. The CLI's `attendees erase` does the same.

What goes:

- The export files of the jobs the erasure saw, whatever their age.
- The staged CSV of those imports that have **finished**.
- The function is `purgeEventJobFiles`. It is given the ids of the jobs that held a file. `eraseAttendees` and `removeAttendees` read those ids at the end of their transaction, under the queue lock (`attendeeJobIdsWithFiles`). So an export that is requested a moment after the erasure, and finishes before the purge runs, keeps its file.
- Why: an export is cheap to run again, and the CSV of a finished import has no use.
- An import that was waiting or running is stopped by the erasure itself ([step 2](#2-the-erasures-own-transaction)), which finishes its job, so its file goes too.
- An import queued after the erasure committed keeps its file, because it still needs it.

How it fails:

- It is best effort, like the wallet follow-up. The erasure never fails because of it.
- A file that cannot be deleted keeps its key. It is reported in the System logs (`job_file_purge_incomplete`, or `job_file_purge_failed` when the purge itself broke). The retention run ([step 3](#3-the-retention-job)) picks it up.
- A request that erased nobody new (a repeat, unknown ids) leaves the files alone.

#### 2. The erasure's own transaction

This step stops the exports and imports that have not finished, inside the erasure's own transaction. `stopOpenAttendeeJobs` does it. `scrubAttendeeTraces` calls it, so `eraseAttendees`, `removeAttendees` and every caller of them get it.

Why it is needed:

- Both kinds of job work from the list as it was before the erasure.
- An export that is being built has read its rows and is making a file that no job names yet, so the purge in [step 1](#1-after-an-erasure-or-a-removal-commits) cannot see it.
- An import creates people from a file that was uploaded before the erasure. Once the erasure has committed, the address of an erased person matches nobody, so the import would create the person again, with the same data.
- A job that is still waiting is no safer than one that runs. The worker can claim it and read while the erasure's transaction is open, and a read does not see what an open transaction has changed.

What it does:

- The erasure closes all of them in its own transaction: status `failed`, the reason in `error`, and the search text of an export scrubbed like for any failed export.
- The worker claims a job only while it is `pending`. An export records its file only while it is `running`. An import takes the row of its job as the first statement of the transaction in which it writes its people, and it writes nothing when the job is not `running` (`ImportStoppedError`).
- Each of these is one conditional update or one locked read. A statement that has to wait for the row the erasure holds checks the row again once the erasure commits, and finds it closed.

Lock order:

- The erasure takes the rows of the open jobs before it locks an attendee (`lockOpenAttendeeJobs`, as the first statement of `eraseAttendees` and `removeAttendees`, after the queue lock).
- So an import that is running is waited for (an erasure can wait as long as the import runs, within the statement limit of the database). Nothing is written by an import while an erasure of the event works. An import that would create somebody from an address the person had before cannot finish unseen.
- Every transaction takes these locks in the same order (the queue, the job rows, then the attendees, with the other locks of [Rules for code](../attendee-erasure.md#rules-for-code) in between), so the waits cannot end in a cycle.

A job that finished before:

- What it wrote is already committed, before the erasure began.
- An export has a key that the purge after the commit finds.
- An import has its people and its result, which the erasure then sees. An address that an import created is another attendee's address, and it is left alone like any other. `scrubImportJobResults` blanks the result, and it is called after this step.
- The staged CSV of a stopped import is deleted by the same purge.

The queue lock covers a job that is being created:

- `lockAttendeeJobQueue` is taken exclusively as the first statement of `eraseAttendees` and `removeAttendees`. That is before any row is locked, so two erasures of one event run one after the other and cannot deadlock over rows they share, such as a resend delivery addressed to someone else's address.
- Requests that create an export or an import job take it shared, in the transaction that inserts the job (`createUnderAttendeeJobQueueLock`). It allows the request to wait for an open erasure for as long as the database allows a statement to run.
- A job that is being created is therefore either committed before the erasure looks (and stopped by it), or created after the erasure has committed.

A job created after the erasure:

- It is a new job. An export reads the list as it is then. An import adds back whoever its file lists, because nothing that identifies an erased person is kept.
- That includes an import whose upload began before the erasure and whose job was queued after it, and `import-attendees` on the command line, which has no job.
- The DSAR procedure says to remove the person from files that are still to be imported.

The scope and the price:

- The stop is for the whole event, whether or not the file of an import lists the person, because telling would mean reading every staged file inside the transaction. An import that was queued meanwhile for another reason is stopped too. An example is a removal with the reason `wrong_import` while the corrected file waits.
- The price: an export or an import that had not finished when someone was erased or removed fails, and has to be started again (an import without that person, if its file lists them).

Tests:

- The integration tests hold an erasure open and check the waits: the claim, the recording of an export's file, the end of an import, and both requests that create a job (`attendee-erase-api.test.ts`, `admin-import.test.ts`).

#### 3. The retention job

This step deletes the files of finished jobs after 7 days. It runs in the worker at boot and about every 24 hours, and as `admitto retention run` (`--dry-run` only counts). The function is `purgeJobFilesForRetention` ([`retention-job-files.ts`](../../../apps/cli/src/lib/retention-job-files.ts)).

What goes:

- The file of a finished export, 7 days after it finished (`EXPORT_FILE_RETENTION_DAYS`).
- The staged CSV of a finished import job, 7 days after it finished (`IMPORT_STAGED_FILE_RETENTION_DAYS`).
- A job that has not finished is never touched.

What it reports:

- The worker logs `export_files`, `staged_import_files`, `orphaned_job_files` ([step 4](#4-the-sweep-of-unnamed-files)) and `failed`. A non-zero `failed` raises the line to a warning.
- `retention run` writes the counts into its audit entry.

#### 4. The sweep of unnamed files

This step deletes files that no job names and that are older than a day. It runs right after the purge in [step 3](#3-the-retention-job), by the same retention job and by `admitto retention run` (`--dry-run` only counts). The function is `sweepOrphanedJobFiles` ([`sweepOrphanedJobFiles.ts`](../../../packages/storage/src/gc/sweepOrphanedJobFiles.ts)), called by `purgeJobFilesForRetention`.

What goes: every file that meets both conditions.

- It is in the job layout: `{org}/events/{event}/{uuid}` with `.csv`, `.xlsx` or `.pdf`, listed by `StorageAdapter.listJobFiles`. So a branding upload or any other file is never a candidate.
- **No job row names it** (`AdminJob.storage_key`, of any status, type or age), and it is **older than a day** (`ORPHANED_JOB_FILE_GRACE_HOURS`).

Why it is safe:

- A file is named a moment after it is written (the worker's update, the enqueue's insert, each cut off by the database after 30 seconds). So an unnamed file that is a day old has no live writer.
- It fails closed. The keys that jobs name are read before the listing, so a file written later is younger than the grace. The key is looked up again right before each delete, so a job that was given it meanwhile keeps its file.
- A file deleted here that was about to be named after all ends as a job whose file is gone. A download answers that with `404 not_ready`, an import fails on it, and the purge counts it as deleted (a missing file is not an error).
- It never touches a file that a job names, so the file of a job created after an erasure stays.
- It writes no job row and takes no lock, so the erasure's lock order ([Rules for code](../attendee-erasure.md#rules-for-code)) is unchanged.
- The erasure does not run it, for the reason given under "Writing" above.

Reporting:

- It logs one line a run. The worker logs `orphaned_job_files` in its retention line, and `retention run` writes `orphanedJobFiles` into its audit entry. There is never one line per file (the worker's relay to the System logs takes 120 a minute).
- A file that cannot be deleted, or a sweep that breaks (the upload directory cannot be read), counts in `failed`, so the line becomes a warning. The other retention steps still run.

The assumption:

- The sweep assumes that the upload directory belongs to this database alone. Another instance with its own database on the same directory, or a restore of an older database next to newer files, would show it files that nobody names.

#### 5. An event is deleted for good

This step deletes every file that the event's jobs left, when a Superadmin deletes the event. `deleteEvent` ([`event-deletion.ts`](../../../apps/web/src/admin/event-deletion.ts), Superadmin only) does it for any job type and status (`deleteEventJobFilesBestEffort`, then `deleteStoredFiles`).

Why it needs care: jobs are not a deletion blocker, and they cascade away with the event. With them goes the only record of the keys, which the retention run reads.

So the transaction does this, in order:

1. It takes the queue lock exclusively. No job can be created until it ends, so none appears behind the read of the rows.
2. It locks the rows of the event's jobs. An import holds its job row for the whole of its transaction and then needs the event row for the people it inserts. So the deletion takes the two in the same order and waits for a running import, whose people then make the event undeletable.
3. It takes the registration queue of the event (`lockRegistrationQueue`). A transaction that is changing a registration (an admission) holds the registration and then needs a share of the event row for the attendee it inserts. So the deletion waits for it before the event row, and that attendee then makes the event undeletable.
4. It locks the event row. A job that is being created for the event holds a share of it through its foreign key. So the deletion waits for that job and deletes it with the rest, and a job that starts later finds the event gone and deletes its own file.
5. It deletes the jobs with `RETURNING "storage_key"` (exactly the rows that went, as of the moment they went).
6. It writes those keys into its audit entry (`jobFileKeys`: a key is organisation, event and a random name, no personal data).

The guest registrations of the event and their queued mail go with it (cascade). They do not keep an event from being deleted. The audit entry says how many went (`registrationsDeleted`, `registrationMailsDeleted`, counts only, and only when there were any).

After the commit, the files are deleted.

Failures:

- It is best effort. A failure never undoes the deletion.
- Every key that could not be deleted is logged, all of them with no cap, on stdout as well as in the System logs: `event_job_files_purge_incomplete`, or `event_job_files_purge_failed` when the cleanup itself broke.
- No row is left to retry from. So the log line and the audit entry are the only records of a file that stays. A process killed between the commit and the deletes loses nothing, because the audit entry holds every key.
- A refused deletion (409) leaves the files alone.
- An export that is running when its event is deleted is the writer's case in [Writing: a file is never left unnamed](#writing-a-file-is-never-left-unnamed).

### Downloads and what is not covered

A download that has read the job shortly before its file is deleted (an erasure, the retention run, an event deletion) answers `404 not_ready`, the same as a job whose file is already gone. `handleDownloadExportJob` maps the storage's `not_found` and nothing else, so any other storage error is still a server error.

What this does not cover:

- The time a file that nobody names stays (a day of grace, then the next retention run), which nothing shortens.
- A file outside the job layout, which the sweep never touches on purpose. The managed-upload sweep (`admitto storage gc`) ignores `.csv`, `.xlsx` and `.pdf` for the same reason: they are not branding uploads.
