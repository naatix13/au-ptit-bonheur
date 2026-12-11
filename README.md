# Au P'tit Bonheur — restaurant website

![Screenshot](docs/screenshot.jpg)

Website for a Turkish, Kurdish, Armenian and Greek restaurant in Marignane (France), open since 2003: menu, opening hours, reviews, table booking, and an admin area where the owner edits everything without touching code.

*Site d'un restaurant turc, kurde, arménien et grec à Marignane depuis 2003 : carte, horaires, avis, réservation en ligne et espace admin.*

## Features
- Public pages: menu by category, dishes of the day, hours, reviews, booking form
- Admin area (password): edit content, upload photos, confirm bookings
- Booking e-mails through Brevo (optional): manager alert, confirmation or refusal (with reason) sent to the customer
- Logo redrawn as SVG, Turkish/Kurdish colour palette, ☰ menu on mobile
- Node.js server with **no dependencies**, data stored in a JSON file

## Run it
```bash
node server.js          # http://localhost:3000  (admin: /admin)
```
Environment variables: `ADMIN_PASSWORD` (required in production), `BREVO_API_KEY` and `MAIL_FROM` (booking e-mails), `PORT`.

On first run, `data.example.json` is copied to `data.json` (the restaurant's menu and reviews, no bookings).

## Stack
HTML · CSS · JavaScript · Node.js (`http`, `fs`, `crypto`)
