# Hydroscope

Solar Ninjas (Team E) · P145 · Urban flood early warning prototype

[Open the dashboard](https://astounding-sunshine-99459c.netlify.app/)

## Run locally

From this directory, run `python -m http.server 8000` and open http://localhost:8000. No build step is required.

Select **Southwest monsoon: heavy** and compare **Rainfall forecast** with **Early warnings**. Move the forecast slider to explore the next 24 hours.

## Project files

- `index.html` and `styles.css` define the dashboard layout and appearance.
- `data.js` and `model.js` provide scenario data and flood calculations.
- `app.js` renders the dashboard and handles interactions.
- `live.js` connects to online weather and location services.

These files were recovered from the deployed Netlify website, excluding the Netlify hosting badge and promotional comment.

Live weather forecasts use Open-Meteo. The prototype does not ingest live satellite, radar or gauge observations. Flood estimates are uncalibrated and the demo does not send public alerts. Follow official IMD and KSNDMC guidance for actual weather emergencies.
