# MegaFXPro Platform v1.2

Professional **MetaTrader 5 Expert Advisor** platform with licensing, **MarzPay** payments (instant activation), real-time market data, MT5 account binding, and a hardened backend.

![MegaFXPro](public/logo.png)

## What’s new in 1.2
- **Immediate subscription activation** when MarzPay reports success (webhook + status polling).
- **MT5 connection** from the member dashboard (link / unlink account numbers).
- Official **logo** integrated across the site.
- **Live forex rates** on the dashboard (real market data feed).
- Trade activity feed (EA can report trades to the server).
- Stronger backend: Helmet, rate limiting, atomic DB writes, security headers, health endpoint.
- Download both compiled `.ex5` and source `.mq5` for licensed members.

## Pricing
| Plan     | Price | Accounts  | Duration  |
|----------|-------|-----------|-----------|
| Starter  | **$30**  | 1         | 6 months  |
| Pro      | **$90**  | 3         | 12 months |
| Lifetime | **$300** | Unlimited | Forever   |

## Support
- Phone / WhatsApp: **0779019391**
- Email: **agentisaac1010@gmail.com**

## Quick start
```bash
cd megafxpro
npm install
npm start
```
Open http://localhost:3000

**Admin:** `admin@megafxpro.com` / `Admin@MegaFX2026!`

> Change admin password, `JWT_SECRET`, `SESSION_SECRET` and Marz keys before production. Use HTTPS and a public `MARZ_CALLBACK_URL`.

## Member flow
1. Register → choose plan → pay with MarzPay (card or mobile money).
2. On successful payment the license is **created and activated immediately**.
3. Dashboard shows the license key. **Link your MT5 account number**.
4. Download the EA (`/download/ea`) or source (`/download/source`).
5. In MT5: Tools → Options → Expert Advisors → allow WebRequest for your site URL.
6. Attach EA to H1 chart, paste license key + server URL, enable AutoTrading.

## Real trading bot (MQL5)
Source: `mql5/MegaFXPro.mq5`

- H4 EMA 50/200 trend filter  
- H1 pullback to EMA 20 + RSI zone + ADX + candle confirmation  
- Risk 1% (adjustable), SL = 1.5×ATR, TP = 2.5R  
- Partial close 50% at 1R → break-even → trail  
- London + New York session filter  
- License validated against your server + locked MT5 account  

Compile in MetaEditor → place `.ex5` in `uploads/` (admin can also upload) and in MT5 `Experts` folder.

## MarzPay
Keys in `.env`.  
Webhook: `POST /api/payments/marz/callback` → activates license **immediately**.  
Frontend also polls `/api/payments/status/:id` so the member sees activation without refresh.

## API highlights
- `POST /api/payments/initiate` – start Marz payment  
- `GET  /api/payments/status/:id` – poll for activation  
- `POST /api/licenses/:id/bind-account` – connect MT5 login  
- `POST /api/licenses/validate` – used by the EA  
- `GET  /api/market/rates` – live forex rates  
- `GET  /api/market/trades` – user’s recent bot trades  
- `GET  /api/health` – uptime check  

## Security
- Helmet security headers  
- Rate limiting on auth & payments  
- JWT + httpOnly cookies  
- Atomic JSON file writes  
- Input validation on MT5 account numbers  
- No sensitive data in client responses  

## Production checklist
1. Set strong `JWT_SECRET` and `SESSION_SECRET`.  
2. Change admin password.  
3. Put real Marz API key/secret and a public HTTPS callback URL.  
4. Serve behind HTTPS (nginx / Cloudflare).  
5. Compile and place the `.ex5` in `uploads/`.  
6. Restrict CORS origin if desired.
