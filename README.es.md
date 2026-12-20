WORK IN PROGRESS


## Run locally

Install Docker with Compose, then copy the example settings.

```sh
cp .env.example .env
```

Set a unique POSTGRES_PASSWORD in .env. Leave the Twilio settings blank to run without sending texts.

```sh
docker compose up
```

Open [the calendar](http://localhost:3000) or [employee hours](http://localhost:3000/employee.html). The [health endpoint](http://localhost:3000/api/health) reports whether the database is connected.

Try adding a sample cleaning appointment, then refresh the page to check that it was saved. Run `docker compose down` to stop the services. The named volume keeps your records between runs.

## How it works

- The two HTML pages share a JavaScript client that calls the Express API on the same origin.
- Express uses pg-promise to read and write PostgreSQL records. Postgres runs the SQL files in `init_data/` when it creates the database volume.
- Every 30 seconds the server checks for due reminders. To enable SMS, set the Twilio account SID, auth token and either a messaging service SID or a sender number. Reminder times use the server time zone.
