# Run judging with the live app

Judges score on their phones, organizers run timed rounds from a control room, and teams can look up when their next judge is coming.

The app is new. Hack Western ran an event on the system it's based on, but this version hasn't run a real one yet. Rehearse with a few friends before you rely on it.

[Try the demo](https://hackwestern.github.io/stallion/demo/) first. It's this app with made-up teams, running in your browser.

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
2. **Teams:** add a Devpost project export, or one team per line. Drafts are skipped. Teams get table numbers in list order, so keep each room's teams together.
3. **Judges:** choose **Let judges sign up with a QR code** and show it at your judge briefing. Judges scan it and type their name. Or add one per line and send each judge their link.
4. **Routes:** plan them, and you'll see when judging will finish.
5. **Judge:** start each round. You can pause, add a minute, or end a round early. Judges can still score a team after its round ends.
6. **Catch up:** after the last round, plan catch-up rounds. Teams that missed a judge get another one. The screen also names judges who visited a team but never saved a score.
7. **Finish:** you're warned if any team is short of scores. Then show the results and download them.

Share the main address with teams. They can find their table, see when a judge is coming and report one who never came. It never shows scores or judge names.

## Prizes with their own judges

Sponsors often judge only the teams that entered their prize. Teams bring their prizes with them from Devpost's Opt-In Prizes column, and you pick a prize next to each judge's name. Everyone else judges the main prizes.

- Prize judges visit teams in the same rounds as everyone else, and a team never has two judges at once.
- Each prize is ranked only on its own judges' scores.
- One prize judge has to see every team that entered, which can add rounds. The plan tells you if it does.
- Prize names can't contain commas, because Devpost separates them with commas.

## Rooms and spreadsheets

To show rooms, import teams with a `room` column. Routes follow your list, so judges rarely change rooms. The columns are `team,room,prizes` for teams and `judge,prize` for judges. Put quotes around several prizes: `"Best Design, Best Health Hack"`.

Mark a judge or team as "Not here" at any time. Late teams and judges can be added during judging, and catch-up rounds will include them.

## Put it online

[![Deploy to Render](https://render.com/images/deploy-to-render-button.svg)](https://render.com/deploy?repo=https://github.com/hackwestern/stallion)

Render asks you for an organizer password, then runs the app with a disk for the scores. In December 2026 that cost about $7.25 a month, charged only for the time it runs. Download your results, then delete the service after the event. Its free plan has no disk, so don't use it for this.

### Or use another host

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

- **A judge loses signal:** they can keep scoring. Their whole route opens up, and scores wait on their phone until they're back online. They should keep the page open, because it can't load again without a connection.
- **The app restarts:** the round and every sent score are still there.
- **A code gets out:** choose **New code** next to that judge. The old link stops working and signs out whoever used it.
- **The sign-up code gets out:** choose **Close sign-up**, then choose **Remove** next to anyone who shouldn't be there. That signs them out and drops their scores. "Not here" is for judges who left early, and keeps the scores they gave. Opening it again makes a new code.
- **You want a backup:** choose **Download all scores** between rounds.
