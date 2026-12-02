#!/bin/sh
# MinIO stand-in for Inkwell's S3 bucket (Ruling 292): development and the rehearsal ONLY, never
# production (Ruling 282: production reads the AWS bucket). Run once by the `*-init` service with
# the minio-client image. Idempotent. Mirrors the AWS setup in docs/pdf-store-contract.md:
#   - the bucket (private);
#   - a WRITER (Inkwell's role): s3:PutObject only, never Get, List or Delete;
#   - a READER (the portal's role, Ruling 287): s3:GetObject on invoices/, credit-notes/ and
#     manifest/, and s3:ListBucket (so a missing object is 404, not 403); never Put or Delete.
# Env: PDF_STORE_URL, PDF_STORE_ROOT_USER, PDF_STORE_ROOT_PASSWORD, PDF_STORE_BUCKET,
#      PDF_STORE_WRITER_KEY/_SECRET, PDF_STORE_READER_KEY/_SECRET; optional SSL_CERT_FILE (the CA).
set -eu
: "${PDF_STORE_URL:?}" "${PDF_STORE_ROOT_USER:?}" "${PDF_STORE_ROOT_PASSWORD:?}" "${PDF_STORE_BUCKET:?}"
: "${PDF_STORE_WRITER_KEY:?}" "${PDF_STORE_WRITER_SECRET:?}" "${PDF_STORE_READER_KEY:?}" "${PDF_STORE_READER_SECRET:?}"
export MC_CONFIG_DIR=/tmp/mc
b="$PDF_STORE_BUCKET"

i=0
until mc alias set store "$PDF_STORE_URL" "$PDF_STORE_ROOT_USER" "$PDF_STORE_ROOT_PASSWORD" >/dev/null 2>&1; do
  i=$((i + 1)); [ "$i" -lt 30 ] || { echo "pdf-store-init: $PDF_STORE_URL not reachable" >&2; exit 1; }
  sleep 1
done
mc mb --ignore-existing "store/$b" >/dev/null
mc anonymous set none "store/$b" >/dev/null

cat > /tmp/writer.json <<JSON
{"Version":"2012-10-17","Statement":[{"Sid":"PutDocumentsOnly","Effect":"Allow","Action":["s3:PutObject"],"Resource":["arn:aws:s3:::$b/*"]}]}
JSON
cat > /tmp/reader.json <<JSON
{"Version":"2012-10-17","Statement":[
 {"Sid":"ReadDocumentsOnly","Effect":"Allow","Action":["s3:GetObject"],"Resource":["arn:aws:s3:::$b/invoices/*","arn:aws:s3:::$b/credit-notes/*","arn:aws:s3:::$b/manifest/*"]},
 {"Sid":"MissingIs404","Effect":"Allow","Action":["s3:ListBucket"],"Resource":["arn:aws:s3:::$b"]}]}
JSON
mc admin policy create store mygronext-writer /tmp/writer.json >/dev/null
mc admin policy create store mygronext-reader /tmp/reader.json >/dev/null
mc admin user add store "$PDF_STORE_WRITER_KEY" "$PDF_STORE_WRITER_SECRET" >/dev/null
mc admin user add store "$PDF_STORE_READER_KEY" "$PDF_STORE_READER_SECRET" >/dev/null
mc admin policy attach store mygronext-writer --user "$PDF_STORE_WRITER_KEY" >/dev/null 2>&1 || true
mc admin policy attach store mygronext-reader --user "$PDF_STORE_READER_KEY" >/dev/null 2>&1 || true
mc admin policy entities store --user "$PDF_STORE_WRITER_KEY" | grep -q mygronext-writer
mc admin policy entities store --user "$PDF_STORE_READER_KEY" | grep -q mygronext-reader
echo "pdf-store-init: bucket $b, writer (put only) and reader (get + list) ready"
