# Guide for AI agents

Stallion plans hackathon judging and ranks the results. If someone asks you to set up judging for their event, follow the steps below. If they ask you to change the code, read "Working on the code".

There are two ways to run an event. Ask which one they want:

- **Spreadsheets:** plan the routes, judge on paper or in a shared sheet, then rank. Follow the next section.
- **The live app:** judges score on their phones and organizers run timed rounds. Follow `docs/app.md`. It is new, so tell them to rehearse with it first.

## Set up judging with spreadsheets

Needs Node.js 22.13 or newer. There is nothing to install, no account and no network access. Run every command from the repo root.

1. Ask the organizer for anything you don't have: the team names in walking order, the judge names, and how many judges should see each team (3 unless they say otherwise), when judging starts and how many minutes each round lasts, including time to walk and finish scoring. Don't invent names.
2. Run `node bin/cli.js init my-event`, then replace the example names in `my-event/teams.csv` and `my-event/judges.csv`. Keep the heading line.
3. Plan the routes:
   `node bin/cli.js schedule --teams my-event/teams.csv --judges my-event/judges.csv --start 10:00 --minutes 7 --scoresheet my-event/scores.csv > my-event/schedule.csv`
4. Tell the organizer how many rounds there are and the finish time, both printed to stderr, and give them `schedule.csv` and `scores.csv`. Both open in Google Sheets or Excel.
5. After judging, get the filled-in score sheet back as a CSV and run:
   `node bin/cli.js score my-event/scores.csv > my-event/results.csv`
6. Report the ranking, any skipped visits printed to stderr, and that teams with a Final of 10 are level on purpose. The organizers should look at those projects again before they pick winners.

## Command behaviour

- Output goes to stdout: CSV by default, or JSON with `--json`. Notes and errors go to stderr.
- The exit code is 0 on success and 1 on any error. Error messages say what to fix.
- Nothing is interactive. Existing files are never overwritten: `init` and `--scoresheet` stop instead.
- `schedule --json` prints `[{ judge, rounds: [team or null] }]`, where null is a free round.
- `score --json` prints `{ teams: [{ rank, team, final, corrected, average, superLikes, judges }], judges: [{ judge, offset, teams }], skipped: [{ row, judge, team }] }`. A negative offset means a strict judge.

## If something goes wrong

- **More judges than teams:** some judges would have to share a team. Use fewer judges, or fewer teams per group.
- **Some judges share no teams with the rest:** their scores can't be compared fairly. Have a linked judge score one of those teams, or rank the groups separately. Don't work around the error.
- **A judge or team drops out after judging starts:** don't make a new schedule, because it would change everyone's route. Change the judge's name in the remaining score sheet rows, or leave the scores blank.

Scores are real people's results. Never fill in, guess or change a score yourself.

## Working on the code

- Plain JavaScript modules with no dependencies and no build step. Keep it that way.
- `app/` is the live app: `event.js` has every rule, `routes.js` lists what each kind of person can ask for, `server.js` checks who is asking, `public/` has the three screens. Put rules in `event.js`, never only in a screen.
- `src/` has the logic and is shared by the command line (`bin/cli.js`) and the web page (`index.html`), so it can't use Node-only APIs.
- `demo/` runs the same `app/` code in a browser, with small stand-ins for `node:sqlite` and `node:crypto`. If `app/event.js` or `app/routes.js` needs another Node module, the demo breaks, so open it after changing them.
- Run `npm test` before you finish. `test/expected-from-original.csv` holds results from the database function used at Hack Western. Don't regenerate it from this code.
