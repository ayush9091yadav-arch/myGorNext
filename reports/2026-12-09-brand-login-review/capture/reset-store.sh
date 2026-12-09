#!/bin/bash
# the store logins' own recent searches and views, as at the start of a run (throwaway database only)
docker exec mygronext-dev-postgres-1 psql -U postgres -d blrev_demo -Atc "delete from dealer.recent_view; delete from dealer.search_history; delete from catalogue.search_miss;"
