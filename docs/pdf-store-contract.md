# Document PDF store: contract between Inkwell (Windows) and myGroNext

**Version 1, 22-11-2026** (Rulings 282-296). Invoices (IN) and credit notes (CN; a goods return,
GR, is a credit note in SAP) reach partners as the exact PDFs SAP prints. The portal never renders
an invoice itself.

## Who does what

| Step    | Where                                                                          | What                                                                                                                                                                                                                                                                                         |
| ------- | ------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Render  | **Inkwell** (`gronext/inkwell`, PowerShell, on the SAP app server, every hour) | Reads SAP with the read-only login and renders each A/R invoice and credit note with SAP's own Crystal layouts, copied for e-mail without the serial-number line (`AR INVOICE - Email.rpt`, `AR CN - Email.rpt`). B2B waits for the IRN (up to 3 days); cancelled documents are not rendered |
| Upload  | **Inkwell**                                                                    | HTTPS PUT (SigV4) of each PDF, then the manifest of each financial year, to the private S3 bucket. Its key may only `s3:PutObject`                                                                                                                                                           |
| E-mail  | Sales Connect (its own read-only key)                                          | The nightly 2 AM mail to customers reads the same bucket. Not part of the portal                                                                                                                                                                                                             |
| Publish | **myGroNext sync worker** (core VM)                                            | After each firm's account sync: reads the manifest and the PDFs with the portal's own read-only key, checks each PDF, and copies the ones that pass into the portal database (`dealer.document_pdf`). Partners download only from the portal, never from S3 (no signed URLs, Ruling 75)      |

The Windows side **already does everything this contract asks** (Inkwell `main`, since
29-10-2026). Nothing new has to be built there. The requirements below are what it must keep
doing; a change to any of them is a contract change.

## The bucket (production)

- AWS S3 `gronext-sap-documents`, region `ap-south-1` (Mumbai): private, all public access
  blocked, versioning on, SSE-S3, a lifecycle rule that expires old manifest versions after 7 days
  (Inkwell `docs/aws-setup.md`). No store runs on the portal's VMs (Ruling 282).
- Development, tests and the rehearsal use MinIO with the same layout and the same two kinds of
  key (`infra/pdf-store/minio-init.sh`).

## Keys (object names)

| Key                                     | What                                                       |
| --------------------------------------- | ---------------------------------------------------------- |
| `invoices/<FY>/<DocNum>.pdf`            | A/R invoice, e.g. `invoices/2026-27/104990.pdf`            |
| `credit-notes/<FY>/<DocNum>.pdf`        | A/R credit note, e.g. `credit-notes/2026-27/12523.pdf`     |
| `<prefix>/<FY>/<DocNum>-<DocEntry>.pdf` | The form used when a DocNum repeats within a type and year |
| `manifest/<FY>/documents.csv`           | Every document of that financial year and its state        |

- `<FY>` is the Indian financial year of the **document date**, April to March: `2026-27`.
- A key is `[A-Za-z0-9._-]` segments joined by `/`, at most 512 characters, with no `.` or `..`
  segment. Any other key in a manifest is never read and counts as a mismatch (Ruling 286).
- The portal only reads keys under `invoices/`, `credit-notes/` and `manifest/` (its key cannot
  read anything else).

## The manifest

`manifest/<FY>/documents.csv`: CSV (RFC 4180; Inkwell quotes every value), a header line, CRLF or
LF line ends, UTF-8 with or without a BOM, at most **10 MB** (a larger manifest is refused unread,
Ruling 96). Inkwell rewrites it whenever a document's state changes, and at least once a day.

| Column          | Values                                                      | Used by the portal                        |
| --------------- | ----------------------------------------------------------- | ----------------------------------------- |
| `type`          | `INV` or `CN`                                               | yes: with `doc_entry`, finds the document |
| `doc_entry`     | SAP DocEntry (whole number)                                 | yes                                       |
| `doc_num`       | SAP DocNum, the number printed on the document              | yes: must equal the document's number     |
| `doc_date`      | `yyyy-MM-dd`                                                | no (the portal uses SAP's date)           |
| `card_code`     | SAP CardCode of the customer                                | yes: must be the firm's                   |
| `status`        | `uploaded`, `waiting_irn`, `cancelled`, `failed`, `pending` | yes: only `uploaded` is published         |
| `irn`           | `Y` / `N`                                                   | no                                        |
| `no_irn_reason` | `b2c`, `same_gstin`, `no_gst`, `grace_expired` or empty     | no                                        |
| `s3_key`        | the object's key (the planned key until it is uploaded)     | yes, only with status `uploaded`          |
| `uploaded_at`   | `yyyy-MM-dd HH:mm:ss` (IST), the last upload of that key    | yes: a change means a newer copy          |
| `sap_update`    | SAP's last change                                           | no                                        |

Rows of another type, or without a whole `doc_entry`, are ignored.

## What Inkwell must keep doing for re-rendered copies

- Upload a re-rendered PDF **before** the manifest that names it, and give the row a new
  `uploaded_at` whenever the object changes (it does today: `uploaded.csv` holds the upload time).
- Keep the row's status `failed` (with the earlier key) while a re-upload has not succeeded: the
  portal then leaves the published copy alone.

## The PDF

Inkwell must keep producing PDFs for which **all** of these hold, or the document stays
unpublished ("PDF not available yet") and operations get a `pdf_mismatch` alert (Rulings 75, 96;
no bypass):

1. At most **5 MB**, and the file starts with `%PDF-`.
2. Real text that pdfjs can read (fonts embedded as text, not drawn as outlines or printed as an
   image), within **50 pages** and **10 seconds**.
3. The document number, exactly as `doc_num`, printed **as a whole token** (no letter, digit, `/`,
   `-`, `.` or `,` touching it) starting within **40 characters after a document label**:
   `Invoice`, `Tax Invoice`, `Credit Note`, `Document`, `Doc`, `Bill` or `Voucher`, followed by
   `No`, `No.`, `Number` or `#` (any case). For example `Invoice No. 104990` or
   `Credit Note No : 12523`.
4. The **customer's GSTIN** (the partner firm's, from SAP), printed whole. A firm without a GSTIN
   (B2C) never gets a PDF in the portal.

Whether the real Crystal layouts meet 2 to 4 is the owner's pre-pilot check (Ruling 291, below);
the synthetic test PDFs do.

## Access keys

**Inkwell (writer, unchanged):** IAM user `inkwell-uploader`, `s3:PutObject` on the bucket only.

**myGroNext (reader, new, owner creates it):** IAM user `mygronext-reader`, no console access, one
inline policy `mygronext-read-only` (Ruling 287):

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Sid": "ReadDocumentsOnly",
      "Effect": "Allow",
      "Action": "s3:GetObject",
      "Resource": [
        "arn:aws:s3:::gronext-sap-documents/invoices/*",
        "arn:aws:s3:::gronext-sap-documents/credit-notes/*",
        "arn:aws:s3:::gronext-sap-documents/manifest/*"
      ]
    },
    {
      "Sid": "MissingIs404",
      "Effect": "Allow",
      "Action": "s3:ListBucket",
      "Resource": "arn:aws:s3:::gronext-sap-documents"
    }
  ]
}
```

`s3:ListBucket` is there only so a missing object answers 404 ("not there yet", retried quietly)
instead of 403, which the portal treats as a broken key and alerts on. The portal never lists. It
cannot be narrowed with an `s3:prefix` condition (a GET carries no prefix, so the answer would be
403 again), and the bucket holds only these three prefixes (Ruling 296). `pdf-source.js check`
fails if a missing PDF is refused. Never `PutObject`,
`DeleteObject` or any other action. The access key (use case "Application running outside AWS",
description `myGroNext on the core VM`) goes into `/etc/mygronext/core.env` only
(`PDF_S3_ACCESS_KEY_ID`, `PDF_S3_SECRET_ACCESS_KEY`), never into chat, e-mail or git. It is never
Inkwell's or Sales Connect's key.

## How the portal reads (Rulings 284-286, 288)

- Settings: `PDF_SOURCE=s3`, `PDF_S3_BUCKET`, `PDF_S3_REGION`, the two key values; for an
  S3-compatible store only, `PDF_S3_ENDPOINT` (an https origin), `PDF_S3_PATH_STYLE=true` and
  `PDF_S3_CA_FILE`. `check-config` refuses http, credentials or a path in the endpoint, loopback,
  link-local (the cloud metadata address) and placeholder hosts, and shipped dev secrets.
- AWS SDK v3, static credentials only (never instance metadata or profile files), no redirect
  followed, every request pinned to `<bucket>.s3.<region>.amazonaws.com:443` (or the configured
  endpoint), TLS 1.2+, connect 5 s / idle 20 s / 30 s per call, 3 attempts.
- The address the host name resolves to is checked at every connect (Ruling 295): never loopback,
  link-local (cloud metadata), unspecified or multicast; for AWS never a private range either.
- A store that is down is asked once: after a failed manifest read or an unreachable store,
  nothing is asked for 5 minutes (Ruling 294), so an outage does not hold the account sync.
- The manifest is read once per financial year with a pending document and reused for 60 s,
  then revalidated by ETag. A PDF's size is HEADed before it is read; both caps are checked on
  Content-Length and again while streaming.
- A manifest that cannot be read for 30 minutes, with no good read between, raises `pdf_source_failing` (severity 2, at most once a day; Ruling 297). A shorter drop raises nothing.
- **Re-rendered copies** (Ruling 293). Inkwell renders a document again under the same key when
  SAP changes (an IRN added after the grace period, an edit after posting) and sets a new
  `uploaded_at`. The portal stores `uploaded_at` with each published copy; when the manifest names
  another upload it reads the new file and replaces the copy only if every check in "The PDF"
  passes. If it fails, the published copy stays and `pdf_mismatch` is raised. Each replacement is
  recorded (`audit.event` `document.pdf_replaced`: ids and SHA-256 hashes); the older file stays
  in S3 through bucket versioning. At most 25 per firm and run.

## Checks

Inside the running worker on the core VM, after the go-live settings:

```sh
CORE exec sync-worker node dist/cli/pdf-source.js check
# manifest 2026-27: 1200 rows, 1150 uploaded
# pdf source ok: one uploaded PDF read (212 KB)
```

The check also asks for a PDF that cannot exist: it must answer "not there". A
`FAILED: a missing PDF is refused ... s3:ListBucket` means the reader policy lacks the second
statement above.

On the build PC, for one real invoice and one real credit note downloaded from the bucket by the
owner (the files and values stay on that machine; nothing goes into git):

```sh
node apps/sync-worker/dist/cli/pdf-source.js match <file.pdf> <DocNum> <customer GSTIN> [--show-text]
# yes  size at most 5 MB
# yes  starts with %PDF-
# ...
# MATCH: this file would be published
```

A `NO` on the label line with `--show-text` shows how the layout prints the number; the label
list is one constant (Ruling 96 undo) if the layout uses another word.

## Development and the rehearsal (MinIO)

`apps/sync-worker/scripts/pdf-upload.ts` is the writer side in Node: it PUTs a directory in this
layout (PDFs first, manifests last, as Inkwell does) with a put-only key, and refuses any endpoint
but an S3-compatible one, so it can never write to the AWS bucket. The rehearsal
(`infra/rehearsal/run.sh`) uses it against MinIO over TLS and then publishes and opens one
synthetic PDF end to end (Ruling 292).
