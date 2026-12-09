set -a; . /home/sa/Desktop/GroNext/mygronext-brandfable/infra/dev/.env; set +a
D=blrev_demo
for v in DATABASE_URL_ADMIN DATABASE_URL_OWNER DATABASE_URL_API DATABASE_URL_AUTH DATABASE_URL_AUTH_DIRECT DATABASE_URL_SYNC; do
  val=${!v}; val=${val%/*}/$D; val=${val/:6432/:5432}; export $v="$val"
done
export POSTGRES_DB=$D TEST_DB_PREFIX=blrev_t_
export REDIS_URL=redis://127.0.0.1:6379/11
export PORT=3397 SYNC_HEALTH_PORT=4397 PROVISIONING_PORT=4398
export PORTAL_ORIGINS=http://localhost:8397,http://localhost:5173
export ORDERING_ENABLED=true ORDER_PUSH=fake DELIVERIES_ENABLED=true DELIVERY_SOURCE=fixture DELIVERY_FIXTURE_DIR=/home/sa/Desktop/GroNext/mygronext-brandfable/.dev-data/deliveries
export ACCOUNT_FIXTURE_DIR=/home/sa/Desktop/GroNext/mygronext-brandfable/.dev-data/sap PDF_SOURCE_DIR=/home/sa/Desktop/GroNext/mygronext-brandfable/.dev-data/pdf
export CATALOGUE_SOURCE=fixture CATALOGUE_FIXTURE_DIR=/home/sa/Desktop/GroNext/mygronext-brandfable/.dev-data/catalogue
export ACCOUNT_DELETION=fake LETTER_READS=fake PUSH_APP=on NOTIFY_PUSH=fake
