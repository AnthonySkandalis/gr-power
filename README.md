# GR Power

Static ENTSO-E dashboard for Greece and neighbouring markets. Serve this directory over HTTP on localhost or HTTPS. There is no runtime build step. The app reads the existing data.json and history.json snapshots. It does not schedule downloads or write back to the data producer.

## Using the dashboard

- **Now** shows Greek day-ahead prices, comparisons, national indicators and neighbouring prices. The rolling mean uses 168 elapsed hours ending in the current hour. Daily statistics and consecutive price windows require every local hour. The first window wins a tie. Use Customize dashboard to hide sections.
- **Prices** lets you select markets and a date range. Spreads subtract the selected market from Greece. Spread frequencies use matching published hours, with equality measured to the cent. Calendar tables use only dates in the selection. Peak hours are weekdays from 08:00 to 20:00 in the displayed zone. CSV includes UTC delivery starts so repeated hours remain distinct.
- **Weekly comparisons** uses seven calendar days ending on the last selected date, the previous seven days and the week ending on the matching date a year earlier. Each week needs all its hours. A local prior-year file can fill gaps in that comparison only.
- **Power** subtracts wind and solar from load. The ramp is the largest one-hour forecast increase between 16:00 and 22:00 tomorrow in the selected zone. The generation mix requires every production series for that area.
- **Flows** uses positive values for exports on border charts. Net import dependency is the signed sum of imports less exports divided by actual demand at the same hour. It requires all five borders. Directional utilization uses net scheduled exports or imports divided by the corresponding NTC. The remaining margin is an estimate. Published available transfer capacity would require additional allocation data. Physical flows toward a cheaper zone are marked uphill.

## Alerts, caching and optional sources

Open the status button for thresholds. Alerts are off by default. When enabled the app checks the loaded prices for the first low or high hour in the next 24 hours, including the current hour. Device notifications require permission and a supporting browser. Checks run on render while the app is open. There is no background push server. A cached fallback is labelled and will not send a device notification.

Prices includes links to [Energy-Charts](https://api.energy-charts.info/) price exports for Hungary, Italy North, Germany–Luxembourg and France. Save the JSON and open it under Compare another market. The linked price series are credited to Bundesnetzagentur | SMARD.de under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The app calculates hourly means and price differences locally. Alternatively import your own hourly CSV, up to 4 MB, with an explicit UTC offset.

```csv
timestamp,eur_mwh
2026-12-16T12:00Z,98.70
2026-12-16T13:00Z,96.40
```

Files stay in memory until removed or reloaded. Imported prices never change the published snapshots.

## Verification

Use Node 22 or later. Run npm ci and npm test for the calculation tests. Run npm run test:browser with Google Chrome installed. For WebKit, run npx playwright install webkit followed by ENGINE=webkit npm run test:browser.

The browser suite uses a temporary loopback server and the snapshot generation time. It checks small and large screens, chart inspection and rotation, alerts with mocked device APIs, date selection, price imports and exports, and cached fallback. Chrome goes offline and WebKit receives HTTP 503 responses. Tests send no device notifications.

## Publishing

Publish GitHub Pages from the root of the frontend branch. Merge UI changes there.
The automated publisher replaces gh-pages. Leave that branch available for data updates.
The live dashboard reads only data.json and history.json from the raw gh-pages URLs.
Local development uses the checked-in fixtures. A service worker retains the last valid
response for each file and labels cached responses. Snapshot publication frequency is unchanged.

## Background notifications

Open GR Power from the Home Screen, tap the status button, choose Morning Market Briefing and/or Data update failure warning, then save. Each device sets its own Athens time. The default is 08:00. Send Test Notification requests one real Web Push without starting a schedule. Disable on this device removes the server registration and unsubscribes. The separate price threshold alerts still run only while the app is open.

The Cloudflare Worker in worker/ uses a five-minute Cron Trigger. It reads the published snapshot when a briefing is due and revalidates it every 30 minutes while warnings are enabled. This does not start any additional ENTSO-E downloads. Briefings cover the current Athens delivery day, including 23- and 25-hour days. Delivery may be delayed by the browser or device. A missed scheduler run has a 30-minute catch-up window.

Failures, partial updates, runs stuck for four hours, snapshots older than 15 hours and two consecutive unreadable snapshots trigger one warning until recovery. This checks published data only. It cannot detect an unpublished job failure immediately or warn during a complete outage of the notification service.

The Worker stores push endpoints, subscription keys, preferences and delivery markers in a dedicated SQLite Durable Object. Its signing key is generated there once. Short-lived rate limits use hashed client addresses. Keep the same namespace and object name on updates. Never commit private keys. Run npm ci in worker/ and use Wrangler with its wrangler.jsonc. The frontend is deployed separately from the frontend branch. Update the service URL in notifications.js if the Worker moves.
