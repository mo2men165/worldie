# Worldie

Football trivia for you and your mates. You get a prompt, you name a correct answer, and the rarer it is **for that prompt**, the better the goal you score.

- **Shootout**: up to 12 in a room answer the same prompt in secret, then watch each other's goals.
- **Hot Ball**: name an answer to pass the ball before it blows.
- **Daily**, **Endless** and **Blitz** to play alone.

No sign-up, ads or daily limits.

## Run it

```bash
npm install
npm run dev
```

Open http://localhost:5173. Without `MONGODB_URI` everything is kept in memory and resets on restart.

`npm test` runs the rules and room tests. `npm run build && npm start` runs the production build on `PORT` (3001 by default).

## How rarity works

Every answer has a fixed value per prompt, set by how likely fans are to say it: hand rankings for the big prompts, career data (appearances, era, fame) for the rest. Nothing players do changes it. See `shared/scoring.ts`.

There are about 3,700 prompts of 35 kinds: clubs, positions, birthplaces, managers, teammates, seasons, tournaments, careers and more. `scripts/more-prompts.ts` and `scripts/third-prompts.ts` build the later waves; a new wave is only ever appended, and held back from past Dailies (`THIRD_WAVE` in `server/select.ts`).

Wrong answers cost only time, and a misspelt right answer gets a "Did you mean…?": see `match` in `server/catalog.ts`.

## Layout

| Path | What |
| --- | --- |
| `server/` | Express and Socket.IO. Owns all rules, rooms and scores |
| `api/server.ts` | Vercel entry point |
| `client/src/pitch/` | The canvas match engine and synthesised sound |
| `client/src/ui/` | React screens |
| `data/game.json` | Built prompts and answers |
| `scripts/` | Rebuilds the data: `npm run data:fetch`, then `npm run data:build` |

Player data comes from [Wikidata](https://www.wikidata.org) (CC0), so a few facts will be missing or wrong. To correct an estimate or a list, edit `scripts/estimates.ts` and rebuild.

## Deploy

Runs on Vercel: static files from the CDN, and the game server as one function (`api/server.ts`) holding the WebSockets. Every push to `main` deploys. It needs a `MONGODB_URI`, which connecting a MongoDB Atlas resource to the project sets for you.

Players in a room may be connected to different servers, so rooms live in MongoDB. Each change is saved only if nobody else got there first, and a change stream tells the other servers. See `server/hub.ts`. Vercel closes connections after a few minutes; the client swaps its own for a new one before then, at a quiet moment.

`npm start` runs the same thing as an ordinary Node server.
