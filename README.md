# donkeytype

A typing speed test with live multiplayer races.

- **Website:** `public/index.html` (one file: typing test, themes, sounds, result graph, race screen)
- **Server:** `server.js` (Node.js, Express and Socket.IO). It serves the website and runs the race rooms.

The website and the race server are one app, so you deploy one thing and it all works on one domain.

## Run it on your computer

You need Node.js 18 or newer (https://nodejs.org).

```bash
npm install
npm start
```

Open http://localhost:3000. To try a race alone, open the page in **two browser windows**: create a race in one,
click the car icon and join with the code in the other, then press start in the first window.

Check that the server works: `npm test` plays a short fake race and prints `All checks passed.`

## Put it on your domain

Racing uses WebSockets, so the server has to stay running all the time. Static hosts that only serve files
(GitHub Pages, plain Netlify, plain Vercel) cannot run it. Pick one of these:

### Option A: Render (easiest, free plan available)
1. Put this folder in a GitHub repository.
2. On https://render.com choose **New > Web Service**, pick the repository. Build command `npm ci --omit=dev`, start command `node server.js`
   (or choose **New > Blueprint** and it reads `render.yaml`).
3. In the service, open **Settings > Custom Domains**, add `donkeytype.com`, and create the DNS records Render shows you.
   HTTPS is set up for you.
4. Free plans go to sleep when nobody visits, so the first load can take about a minute. A paid plan stays awake.

### Option B: Railway or Fly.io
Both read the `Dockerfile` in this folder. Create a project from the repo, add your custom domain in their dashboard, and point your DNS at them.

### Option C: Your own server (VPS)
```bash
git clone <your repo> donkeytype && cd donkeytype
npm ci --omit=dev
sudo npm i -g pm2
pm2 start server.js --name donkeytype && pm2 save && pm2 startup
```
Then copy `nginx.conf.example` into nginx, change the domain, and run `sudo certbot --nginx -d donkeytype.com`
to get free HTTPS. The nginx file already has the lines that WebSockets need.

### DNS
At your domain registrar, add the records your host tells you to (usually an `A` record for `@` and a `CNAME` for `www`).
It can take a few minutes up to a few hours to start working.

## Settings (all optional, set them as environment variables)

| Name | Default | What it does |
|---|---|---|
| `PORT` | 3000 | Port the server listens on (hosts like Render set this for you) |
| `RACE_WORDS` | 30 | Words in each race |
| `MAX_PLAYERS` | 8 | Players per room |
| `MAX_ROOMS` | 2000 | Rooms at the same time |
| `MAX_CPS` | 35 | Fastest believable typing speed in characters per second (about 420 wpm) |
| `CORS_ORIGIN` | none | Only needed if the website is hosted on a different domain than this server |

## How a race works

1. Someone clicks the car icon and chooses **create race**. The server makes a 4-letter room code.
2. Friends click the car icon, choose **join race**, and type the code. Joining is only possible before a race starts.
3. The host presses **start race**. The server picks 30 words, sends them to everyone, and counts down 3 seconds.
4. Each browser sends how many characters it has typed correctly. The server limits the speed to a believable
   maximum, works out each player's wpm, measures finishing times with its own clock, and sends the standings to everyone.
5. If the host leaves, the next player becomes host. Empty rooms are deleted.

## Good to know

- Rooms are kept in the server's memory. If the server restarts, running races end. That is fine for one server.
  To run several servers at once later, add the Socket.IO Redis adapter.
- The speed limit stops obvious cheating, but a determined cheater who fakes slow, steady progress could still do it.
  Fully fair results would need the server to receive every key press and check it. That is a good next step.
- Accounts, saved scores and leaderboards are not included yet. You would add a database (for example Postgres or MongoDB) and a login.
- The notification panel is a design for now: it shows test-failed notices from your session and nothing from the server.

## Files

```
server.js              the server
words.js               the word list used for races
public/index.html      the whole website
public/sounds/         recorded sound effects used by the website
tests/smoke.js         automatic check of the race server
Dockerfile             for Railway, Fly.io or any Docker host
render.yaml            for Render
nginx.conf.example     for your own server
.env.example           the optional settings
```

`public/sounds/freesound_community-mechanical-keyboard-44701.mp3` is the [Pixabay Mechanical Keyboard sound effect](https://pixabay.com/sound-effects/film-special-effects-mechanical-keyboard-44701/), used under the [Pixabay Content License](https://pixabay.com/service/license-summary/).
