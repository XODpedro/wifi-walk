<div align="center">

<img src="build/icon.png" width="96" alt="Wi-Fi Walk icon">

# Wi-Fi Walk

**A Wi-Fi heatmap of your home, made by walking around with your phone.**<br>
No app to install on the phone, no cloud, no accounts. Windows, macOS and Linux.

[Download](https://github.com/XODpedro/wifi-walk/releases/latest) · [How to do a walk](#how-to-do-a-walk) · [Build from source](#build-from-source)

</div>

---

## What it does

- **A map, not a single number.** A speed test tells you how fast your Wi-Fi is where you're sitting. Wi-Fi Walk shows you how good it is in every room, as a colour map over your floor plan: green is good, amber is so-so, red is bad.
- **Your phone is the probe.** Scan a QR code and the phone opens a page served by your computer. Walk to a spot, tap where you are on the plan, press **Measure here**. That's it.
- **Real measurements.** At each spot the phone measures latency, jitter, packet loss, download and upload speed between itself and your computer, over your own network.
- **Live.** Each result appears on the computer right away as a point, and the heatmap grows as you walk.
- **Compare walks.** Walks are saved, so you can check "before and after moving the router" or "with and without the mesh node".
- **Export.** Save the map as a PNG and the points as a CSV.
- **Private.** Everything stays on your network. Nothing is sent to the internet.

## Screenshots

<table>
<tr>
<td width="72%"><img src="docs/desktop.png" alt="Wi-Fi Walk heatmap of an apartment"></td>
<td width="28%"><img src="docs/phone.png" alt="The phone page after a measurement"></td>
</tr>
<tr>
<td align="center"><sub>The heatmap builds up as you walk (demo data)</sub></td>
<td align="center"><sub>The phone, in the browser</sub></td>
</tr>
</table>

## Download

Get the latest version from [Releases](https://github.com/XODpedro/wifi-walk/releases/latest):

| System | File |
| --- | --- |
| Windows | `WiFi-Walk-x.y.z-setup.exe` (installer) or `WiFi-Walk-x.y.z-portable.exe` (no install) |
| macOS (Apple Silicon) | `WiFi-Walk-x.y.z-mac-arm64.dmg` |
| macOS (Intel) | `WiFi-Walk-x.y.z-mac-x64.dmg` |
| Linux | `.AppImage` or `.deb` |

**First start**

- **Windows** asks whether Wi-Fi Walk may use the network. Allow it on **private networks**, otherwise your phone can't reach it. The app isn't signed yet, so SmartScreen may say "Windows protected your PC": click **More info → Run anyway**.
- **macOS** asks for **Local Network** access. Allow it. The app isn't notarized yet, so the first time right-click the app and choose **Open**.

## How to do a walk

1. **Plug the computer into the router with a cable** if you can (see [why](#honest-limits)). Then open Wi-Fi Walk.
2. **Choose a plan.**
   - **Load a floor plan image**: a photo of the plan from your rental listing, a scan, or a quick drawing. PNG or JPG.
   - **Quick grid plan**: no drawing needed. Type the width and depth of your home in meters, then click on the grid to name the rooms.
3. **Mark the router** (optional): click **Mark router**, then click where it is on the plan.
4. **Scan the QR code** on the right with your phone camera and open the link. The phone must be on the Wi-Fi you want to map.
5. **Walk and tap.** Go to a spot, tap where you are on the plan (pinch or use **+** to zoom), and press **Measure here**. Stand still for about 8 seconds. The result shows on the phone with a grade (Great, Good, Weak, Bad) and on the computer as a new point.
6. **Repeat** in every room: corners, the sofa, the desk, the bed, the balcony. 10 to 20 points cover a normal flat.
   - **Measure again here** repeats the last spot and replaces its result.
   - **Undo last point** removes your last point.
7. **Read the map.** Switch between **Download**, **Upload**, **Latency** and **Loss** on the right. Hover a point to see all its numbers.
8. **Export PNG / CSV**, or start a **New walk** on the same plan after you change something, and compare the two in **Saved walks**.

## What is measured, and how

Everything runs between the phone's browser and a small server inside the app on your computer.

| Measure | How |
| --- | --- |
| Latency | 20 tiny messages over a WebSocket, each timed on the phone with `performance.now()`. The median round trip is the latency. If WebSockets are blocked, it falls back to 20 small HTTP requests. |
| Jitter | The average change between one round trip and the next. |
| Loss | Messages with no answer within 1 second count as lost. |
| Download | The phone reads random, incompressible bytes from the computer on 3 connections for 3 seconds (after a short warm-up) and counts them as they arrive. |
| Upload | The phone sends random bytes on 2 connections for 3 seconds, in chunks that grow on fast links. The computer counts every byte. |
| Heatmap | Inverse-distance weighting between your points, drawn over the plan. The colour fades out far from any point, so empty parts of the plan stay empty instead of showing made-up values. |

Colours: download and upload are green from 200 Mb/s and red below 10 Mb/s; latency is green under 5 ms and red over 80 ms; loss is red from 5%. The grade of a point is its weakest part (speed, latency or loss).

## Honest limits

- **It doesn't read the Wi-Fi signal strength (dBm).** Phone browsers aren't allowed to, on iPhone or Android. Instead Wi-Fi Walk measures what you actually feel: real throughput and latency at each spot. That's usually more useful, but it's not a signal-strength survey.
- **The computer should be on a cable.** Then every result is the phone's Wi-Fi alone. If the computer is on Wi-Fi too, each result measures both links (phone to router, and router to computer), so a slow computer link drags every point down. Wi-Fi Walk tells you which case you're in.
- **It measures your local network, not your internet.** A green map means your Wi-Fi is good; your internet plan can still be slower than that.
- **Results move.** Wi-Fi changes with people, doors, microwaves and neighbours. Stand still while measuring, and measure a spot again if it looks odd.
- **Phone screen sleep.** Keep the page open and the screen on while you walk; a locked phone stops measuring.

## The phone can't connect?

1. **Windows Firewall.** Click **Allow Wi-Fi Walk in Windows Firewall** under the QR code. It only lets in devices from your local network.
2. **Same network.** Phone and computer must be on the same network, without a VPN. A "guest" Wi-Fi is usually a separate network.
3. **Client isolation.** Some routers, guest networks, offices and universities keep Wi-Fi devices apart, so they can't talk to each other.
   - Turn off "client isolation" / "AP isolation" in the router, or connect the computer to the router by cable.
   - **On Windows** you can click **Use this PC's own Wi-Fi**: scan the first QR code to join the PC's hotspot, then the second to open Wi-Fi Walk. Keep in mind that then you map **the computer's** Wi-Fi, not your router's. Wi-Fi Walk turns the hotspot off again when you close it.

## Privacy

- The phone talks only to your computer, over your local network. No data goes to the internet, there's no account and no tracking.
- The QR code holds a secret key made fresh each time the app starts. Without it the phone page and every measurement endpoint refuse to answer, so only someone who can see your screen can connect.
- The app window itself is blocked from the network; it only shows local files.
- Walks and plans are saved as plain JSON files (plus the plan picture) in the app's data folder on your computer.

## Build from source

You need [Node.js](https://nodejs.org/) 20 or newer.

```bash
git clone https://github.com/XODpedro/wifi-walk.git
cd wifi-walk
npm install
npm start          # run it
npm test           # run the tests
npm run dist:win   # or dist:mac / dist:linux
```

`WIFIWALK_FAKE=1 npm start` opens a sample apartment with two walks, for trying the window without walking around. Releases are built for every system by GitHub Actions when a version tag is pushed.

## Project layout

```
src/
  main.js            window, plans and walks, IPC
  preload.js         the bridge the window may use
  core/
    server.js        phone page, plan image, WebSocket echo, download and upload endpoints
    store.js         saved plans and walks (JSON files)
    link.js          is this computer on Wi-Fi or on a cable?
    hotspot.js       Windows mobile hotspot (WinRT tethering API)
    util.js          network addresses
    fake.js          the sample apartment for WIFIWALK_FAKE=1
  shared/walk.js     metrics, colours, grades, heatmap maths, CSV (used by window, phone and tests)
  phone/index.html   the page your phone opens
  ui/                the desktop window
test/                server, heatmap, CSV and storage tests
```

Built with [Electron](https://www.electronjs.org/). The only dependencies are [`qrcode`](https://github.com/soldair/node-qrcode) and [`ws`](https://github.com/websockets/ws).

## License

[AGPL-3.0](LICENSE). You can use, change and share Wi-Fi Walk. If you share a changed version, keep the "Made by XODpedro" credit visible in the app (see [NOTICE](NOTICE)).

<div align="center"><sub>Made by <a href="https://github.com/XODpedro">XODpedro</a></sub></div>
