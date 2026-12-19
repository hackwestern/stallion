# Stallion

Hackathon judging that runs on time. Know exactly when it will end. Plan which team each judge visits, then correct the scores for strict and generous judges. **[Try the live demo](https://hackwestern.github.io/stallion/demo/)**: run a pretend hackathon as the organizer, a judge and a team.

This is the scheduling and scoring from [Hack Western](https://hackwestern.com), pulled out of our website so other hackathons can use it.

There are two ways to use it:

- **[Plan and rank in your browser](#use-it-in-your-browser)** with spreadsheets. Nothing to install.
- **[Run the live app](docs/app.md)**, where judges score on their phones, organizers run timed rounds and prizes can have their own judges. It's new and hasn't run a real event yet, so rehearse with it first.

## Use it in your browser

Open **[hackwestern.github.io/stallion](https://hackwestern.github.io/stallion/)**. There is nothing to install, and names and scores never leave your computer.

1. Paste your teams and judges, one per line, set the start time and minutes per round, and choose **Plan routes**. It tells you when judging will finish.
2. Download the schedule and the score sheet. Both open in Google Sheets or Excel.
3. Fill in the score sheet during judging.
4. Load the filled-in sheet into step 2 of the page and choose **Rank teams**.

List teams in walking order. Numbering tables in a snake, so each row starts where the last one ended, keeps the walks short.

## Ask an AI agent to set it up

Give your agent this repo and your lists of teams and judges:

> Set up judging for our hackathon using https://github.com/hackwestern/stallion. Follow its AGENTS.md.

[AGENTS.md](AGENTS.md) has the steps, the output formats and what to do when something goes wrong.

## Use the command line

You need [Node.js](https://nodejs.org) 22.13 or newer.

```sh
git clone https://github.com/hackwestern/stallion.git
cd stallion
node bin/cli.js init my-event
```

Put your names in `my-event/teams.csv` and `my-event/judges.csv`, then run:

```sh
node bin/cli.js schedule --teams my-event/teams.csv --judges my-event/judges.csv --scoresheet my-event/scores.csv > my-event/schedule.csv
```

Fill in `my-event/scores.csv` during judging, then run:

```sh
node bin/cli.js score my-event/scores.csv > my-event/results.csv
```

Add `--start 10:00 --minutes 7` to the schedule to get round times and the finish time. Add `--json` to either command for JSON, or run `node bin/cli.js --help` for every option.

## What you get

**The schedule**

- It uses the fewest rounds possible, so you know the finish time before you start.
- Every team gets three different judges, or another number you choose.
- Two judges are never at the same team in the same round.
- Each judge's next stop is the next team on your list. The only long walk is from the last team back to the first.

**The results**

Each judge is compared with the other judges who scored the same teams. A judge who keeps landing below them is probably strict, so their scores go up.

- **Corrected** is the team's average after the correction.
- **Final** rescales that so an average team gets 5 and about the top 10% get 10. If fewer teams are above average, fewer get 10. Three scores can't reliably separate the very best teams, so look at those projects again yourselves.
- **Super likes** break ties in Final. Teams that are still level share a rank.

## Limits of the browser tool

- It needs at least as many teams as judges.
- It doesn't handle no-shows or prizes with their own judges. The [live app](docs/app.md) does. If a judge or team drops out, move those visits by hand or leave the scores blank. The scoring copes with missing visits as long as shared teams still link all the judges.
- The correction helps most when strict judges are spread around the room. In our simulations of 89 and 100 teams, it put 66% to 70% of the true top 10% in the top 10%, against 58% to 68% for plain averages. Mix up your judge list before you plan, so judges from one company don't all start in one corner.
- If all three of a team's judges are strict and share few other teams, the correction is weaker.

## Use it in your own app

If your hackathon already has a website or judging app, add the scheduling and scoring to it:

```sh
npm install github:hackwestern/stallion
```

```js
import { buildSchedule, scoreTeams } from "@hackwestern/stallion";

const schedule = buildSchedule(teams, judges, { visits: 3 });
// [{ judge, rounds: [team, team, null] }], where null is a free round

const { teams: ranking, judges: offsets } = scoreTeams([
  { judge: "Ana", team: "Team 1", score: 8, superLike: true },
  // one entry per visit
]);
```

It has no dependencies and runs in Node.js or the browser. You bring the screens judges use and the place scores are stored. If you want those too, host the [live app](docs/app.md).

## Other judging tools

[Gavel](https://github.com/anishathalye/gavel) and [Jury](https://github.com/hackutd/jury) rank projects by comparing them with each other, and both have run at real events. Pick one of those if you'd rather not have judges give scores. Stallion plans every route in advance, so you know when judging will end.

Run the tests with `npm test`. One of them checks the results against the database function we used at the event.

MIT licensed.
