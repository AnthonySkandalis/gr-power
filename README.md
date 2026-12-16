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
