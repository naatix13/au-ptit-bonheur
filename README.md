# Au P'tit Bonheur — restaurant website

![Screenshot](docs/screenshot.jpg)

Website for a restaurant in Marignane (France): menu, opening hours, reviews, table booking, and an admin area where the owner edits everything without touching code.

*Site d'un restaurant à Marignane : carte, horaires, avis, réservation en ligne et espace admin.*

## Features
- Public pages: menu by category, dishes of the day, hours, reviews, booking form
- Admin area (password): edit content, upload photos, confirm bookings
- Booking e-mails through Brevo (optional)
- Node.js server with **no dependencies**, data stored in a JSON file

## Run it
```bash
node server.js          # http://localhost:3000  (admin: /admin)
```
Environment variables: `ADMIN_PASSWORD` (required in production), `BREVO_API_KEY` and `MAIL_FROM` (booking e-mails), `PORT`.

On first run, `data.example.json` is copied to `data.json` (sample reviews, no bookings).

## Stack
HTML · CSS · JavaScript · Node.js (`http`, `fs`, `crypto`)
