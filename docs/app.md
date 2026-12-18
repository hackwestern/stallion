# Run judging with the live app

Judges score on their phones, organizers run timed rounds from a control room, and teams can look up when their next judge is coming.

The app is new. Hack Western ran an event on the system it's based on, but this version hasn't run a real one yet. Rehearse with a few friends before you rely on it.

## Start it

You need [Node.js](https://nodejs.org) 22.13 or newer. There is nothing else to install.

```sh
git clone https://github.com/hackwestern/stallion.git
cd stallion
STALLION_PASSWORD="choose-a-long-password" npm start
```

Open `http://localhost:3000/organizer` and sign in with that password.

## Run an event

1. **Settings:** set the judges per team, the minutes per round and what judges score.
2. **Teams:** add a Devpost project export, or one team per line. Drafts are skipped. Teams get table numbers in list order.
3. **Judges:** add one per line, then send each judge their link. It signs them in.
4. **Routes:** plan them, and you'll see when judging will finish.
5. **Judge:** start each round. You can pause, add a minute, or end a round early. Judges can still score a team after its round ends.
6. **Catch up:** after the last round, plan catch-up rounds. Teams that missed a judge get another one.
7. **Finish:** show the results and download them.

Share the main address with teams. They can find their table, see when a judge is coming and report one who never came. It never shows scores or judge names.

Mark a judge or team as "Not here" at any time. Late teams and judges can be added during judging, and catch-up rounds will include them.

## Put it online

Judges need to reach it from their phones, so run it on a server that has:

- **HTTPS.** Most hosts add it for you. Without it, codes and scores can be read on shared Wi-Fi.
- **A disk that survives restarts.** Everything is in one file, `stallion.db`. Some hosts wipe their disk on every restart, and you would lose the event.
- **One copy of the app.** Don't turn on autoscaling.

With Docker:

```sh
docker build -t stallion .
docker run -p 3000:3000 -v stallion-data:/data -e STALLION_PASSWORD="choose-a-long-password" stallion
```

| Setting | What it does |
| --- | --- |
| `STALLION_PASSWORD` | Organizer password, 8 characters or more. Without it, a random one is printed at each start. |
| `STALLION_DATA` | Folder for the database. Default `data`, or `/data` in Docker. |
| `PORT` | Default 3000. |
| `TRUST_PROXY` | Set to `1` if your host puts a proxy in front of the app, which most do. Leave it out otherwise. |

## If something goes wrong

- **A judge loses signal:** they can keep scoring. Scores wait on their phone and send when they're back online. They shouldn't clear their browser or switch phones until then.
- **The app restarts:** the round and every sent score are still there.
- **A code gets out:** choose **New code** next to that judge. The old link stops working and signs out whoever used it.
- **You want a backup:** choose **Download all scores** between rounds.
