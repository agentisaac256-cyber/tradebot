//+------------------------------------------------------------------+
//|                                                  MegaFXPro.mq5   |
//|                        Professional Trend + Pullback EA for MT5  |
//|  License server validates key + MT5 account before trading.      |
//+------------------------------------------------------------------+
#property copyright "MegaFXPro"
#property link      "https://megafxpro.com"
#property version   "1.10"
#property strict

#include <Trade/Trade.mqh>

//--- inputs
input group "=== License ==="
input string   InpLicenseKey     = "";                    // License key from Member Dashboard
input string   InpLicenseServer  = "http://localhost:3000"; // Your MegaFXPro website URL (no trailing slash)
input int      InpLicenseCheckMin = 60;                   // Re-check license every N minutes

input group "=== Risk ==="
input double   InpRiskPercent    = 1.0;                   // Risk per trade (% of balance)
input double   InpATRMultSL      = 1.5;                   // Stop loss = ATR * this
input double   InpRewardR        = 2.5;                   // Take-profit target in R
input double   InpPartialAtR     = 1.0;                   // Partial close at this R
input double   InpPartialPct     = 50.0;                  // % of volume to close at partial
input int      InpMaxOpenTrades  = 2;                     // Max simultaneous positions
input ulong    InpMagic          = 20261203;              // Magic number

input group "=== Strategy ==="
input ENUM_TIMEFRAMES InpTFEntry = PERIOD_H1;             // Entry timeframe
input ENUM_TIMEFRAMES InpTFTrend = PERIOD_H4;             // Trend filter timeframe
input int      InpEMAFast        = 20;                    // EMA for pullback
input int      InpEMAMid         = 50;                    // H4 EMA mid
input int      InpEMASlow        = 200;                   // H4 EMA slow
input int      InpATRPeriod      = 14;
input int      InpRSIPeriod      = 14;
input double   InpRSIMin         = 40.0;                  // RSI lower for buy zone
input double   InpRSIMax         = 60.0;                  // RSI upper for sell zone
input int      InpADXPeriod      = 14;
input double   InpADXMin         = 20.0;                  // Minimum ADX for trend strength

input group "=== Sessions (server time) ==="
input int      InpLondonStart    = 8;                     // London start hour
input int      InpLondonEnd      = 17;
input int      InpNYStart        = 13;
input int      InpNYEnd          = 22;
input bool     InpUseSession     = true;

//--- globals
CTrade         trade;
bool           g_licensed = false;
datetime       g_lastLicenseCheck = 0;
string         g_licenseError = "";
int            hEMA_H1, hEMA50_H4, hEMA200_H4, hATR, hRSI, hADX;

//+------------------------------------------------------------------+
int OnInit()
{
   trade.SetExpertMagicNumber(InpMagic);
   trade.SetDeviationInPoints(20);
   trade.SetTypeFillingBySymbol(_Symbol);

   hEMA_H1    = iMA(_Symbol, InpTFEntry, InpEMAFast, 0, MODE_EMA, PRICE_CLOSE);
   hEMA50_H4  = iMA(_Symbol, InpTFTrend, InpEMAMid, 0, MODE_EMA, PRICE_CLOSE);
   hEMA200_H4 = iMA(_Symbol, InpTFTrend, InpEMASlow, 0, MODE_EMA, PRICE_CLOSE);
   hATR       = iATR(_Symbol, InpTFEntry, InpATRPeriod);
   hRSI       = iRSI(_Symbol, InpTFEntry, InpRSIPeriod, PRICE_CLOSE);
   hADX       = iADX(_Symbol, InpTFEntry, InpADXPeriod);

   if(hEMA_H1==INVALID_HANDLE || hEMA50_H4==INVALID_HANDLE || hEMA200_H4==INVALID_HANDLE ||
      hATR==INVALID_HANDLE || hRSI==INVALID_HANDLE || hADX==INVALID_HANDLE)
   {
      Print("MegaFXPro: indicator handle error");
      return INIT_FAILED;
   }

   if(StringLen(InpLicenseKey) < 8)
   {
      g_licenseError = "Enter license key in EA inputs";
      Print("MegaFXPro: ", g_licenseError);
   }
   else
   {
      CheckLicense(true);
   }

   EventSetTimer(60);
   return INIT_SUCCEEDED;
}

//+------------------------------------------------------------------+
void OnDeinit(const int reason)
{
   EventKillTimer();
   IndicatorRelease(hEMA_H1);
   IndicatorRelease(hEMA50_H4);
   IndicatorRelease(hEMA200_H4);
   IndicatorRelease(hATR);
   IndicatorRelease(hRSI);
   IndicatorRelease(hADX);
}

//+------------------------------------------------------------------+
void OnTimer()
{
   if(TimeCurrent() - g_lastLicenseCheck >= InpLicenseCheckMin * 60)
      CheckLicense(false);
}

//+------------------------------------------------------------------+
void OnTick()
{
   ManageOpenPositions();

   if(!g_licensed) return;
   if(!IsNewBar(InpTFEntry)) return;
   if(CountOurPositions() >= InpMaxOpenTrades) return;
   if(InpUseSession && !InTradingSession()) return;

   int trend = H4Trend(); // 1 buy, -1 sell, 0 none
   if(trend == 0) return;

   double ema[], atr[], rsi[], adx[];
   ArraySetAsSeries(ema, true);
   ArraySetAsSeries(atr, true);
   ArraySetAsSeries(rsi, true);
   ArraySetAsSeries(adx, true);

   if(CopyBuffer(hEMA_H1, 0, 0, 3, ema) < 3) return;
   if(CopyBuffer(hATR, 0, 0, 2, atr) < 2) return;
   if(CopyBuffer(hRSI, 0, 0, 2, rsi) < 2) return;
   if(CopyBuffer(hADX, 0, 0, 2, adx) < 2) return;

   double close1 = iClose(_Symbol, InpTFEntry, 1);
   double open1  = iOpen(_Symbol, InpTFEntry, 1);
   double low1   = iLow(_Symbol, InpTFEntry, 1);
   double high1  = iHigh(_Symbol, InpTFEntry, 1);

   // Pullback to EMA20 + RSI neutral zone + ADX strength + decisive candle
   bool touchEMA_buy  = (low1 <= ema[1] && close1 > ema[1]);
   bool touchEMA_sell = (high1 >= ema[1] && close1 < ema[1]);
   bool rsiOk_buy     = (rsi[1] >= InpRSIMin && rsi[1] <= 55.0);
   bool rsiOk_sell    = (rsi[1] <= InpRSIMax && rsi[1] >= 45.0);
   bool adxOk         = (adx[1] >= InpADXMin);
   bool bullCandle    = (close1 > open1);
   bool bearCandle    = (close1 < open1);

   double atrVal = atr[1];
   if(atrVal <= 0) return;

   if(trend > 0 && touchEMA_buy && rsiOk_buy && adxOk && bullCandle)
   {
      double sl = close1 - InpATRMultSL * atrVal;
      double riskPts = close1 - sl;
      if(riskPts <= 0) return;
      double tp = close1 + InpRewardR * riskPts;
      double lots = CalcLots(riskPts);
      if(lots <= 0) return;
      trade.Buy(lots, _Symbol, 0, sl, tp, "MegaFXPro BUY");
   }
   else if(trend < 0 && touchEMA_sell && rsiOk_sell && adxOk && bearCandle)
   {
      double sl = close1 + InpATRMultSL * atrVal;
      double riskPts = sl - close1;
      if(riskPts <= 0) return;
      double tp = close1 - InpRewardR * riskPts;
      double lots = CalcLots(riskPts);
      if(lots <= 0) return;
      trade.Sell(lots, _Symbol, 0, sl, tp, "MegaFXPro SELL");
   }
}

//+------------------------------------------------------------------+
int H4Trend()
{
   double e50[], e200[];
   ArraySetAsSeries(e50, true);
   ArraySetAsSeries(e200, true);
   if(CopyBuffer(hEMA50_H4, 0, 0, 2, e50) < 2) return 0;
   if(CopyBuffer(hEMA200_H4, 0, 0, 2, e200) < 2) return 0;
   if(e50[0] > e200[0]) return 1;
   if(e50[0] < e200[0]) return -1;
   return 0;
}

//+------------------------------------------------------------------+
bool InTradingSession()
{
   MqlDateTime t;
   TimeToStruct(TimeCurrent(), t);
   int h = t.hour;
   bool london = (h >= InpLondonStart && h < InpLondonEnd);
   bool ny     = (h >= InpNYStart && h < InpNYEnd);
   return london || ny;
}

//+------------------------------------------------------------------+
bool IsNewBar(ENUM_TIMEFRAMES tf)
{
   static datetime last = 0;
   datetime t = iTime(_Symbol, tf, 0);
   if(t != last) { last = t; return true; }
   return false;
}

//+------------------------------------------------------------------+
int CountOurPositions()
{
   int n = 0;
   for(int i = PositionsTotal() - 1; i >= 0; i--)
   {
      if(!PositionSelectByTicket(PositionGetTicket(i))) continue;
      if(PositionGetString(POSITION_SYMBOL) != _Symbol) continue;
      if((ulong)PositionGetInteger(POSITION_MAGIC) != InpMagic) continue;
      n++;
   }
   return n;
}

//+------------------------------------------------------------------+
double CalcLots(double riskPrice)
{
   double balance = AccountInfoDouble(ACCOUNT_BALANCE);
   double riskMoney = balance * InpRiskPercent / 100.0;
   double tickSize = SymbolInfoDouble(_Symbol, SYMBOL_TRADE_TICK_SIZE);
   double tickValue = SymbolInfoDouble(_Symbol, SYMBOL_TRADE_TICK_VALUE);
   double point = SymbolInfoDouble(_Symbol, SYMBOL_POINT);
   if(tickSize <= 0 || tickValue <= 0 || riskPrice <= 0) return 0;

   double moneyPerLot = (riskPrice / tickSize) * tickValue;
   if(moneyPerLot <= 0) return 0;
   double lots = riskMoney / moneyPerLot;

   double minLot = SymbolInfoDouble(_Symbol, SYMBOL_VOLUME_MIN);
   double maxLot = SymbolInfoDouble(_Symbol, SYMBOL_VOLUME_MAX);
   double step   = SymbolInfoDouble(_Symbol, SYMBOL_VOLUME_STEP);
   lots = MathFloor(lots / step) * step;
   if(lots < minLot) lots = 0;
   if(lots > maxLot) lots = maxLot;
   return NormalizeDouble(lots, 2);
}

//+------------------------------------------------------------------+
void ManageOpenPositions()
{
   for(int i = PositionsTotal() - 1; i >= 0; i--)
   {
      ulong ticket = PositionGetTicket(i);
      if(!PositionSelectByTicket(ticket)) continue;
      if(PositionGetString(POSITION_SYMBOL) != _Symbol) continue;
      if((ulong)PositionGetInteger(POSITION_MAGIC) != InpMagic) continue;

      double openPrice = PositionGetDouble(POSITION_PRICE_OPEN);
      double sl = PositionGetDouble(POSITION_SL);
      double tp = PositionGetDouble(POSITION_TP);
      double vol = PositionGetDouble(POSITION_VOLUME);
      long type = PositionGetInteger(POSITION_TYPE);
      double current = PositionGetDouble(POSITION_PRICE_CURRENT);

      // Risk distance at entry
      double risk = MathAbs(openPrice - sl);
      if(risk <= 0) continue;

      double profitR = 0;
      if(type == POSITION_TYPE_BUY)
         profitR = (current - openPrice) / risk;
      else
         profitR = (openPrice - current) / risk;

      // Partial at 1R: close half and move SL to BE
      string comment = PositionGetString(POSITION_COMMENT);
      if(profitR >= InpPartialAtR && StringFind(comment, "partial") < 0)
      {
         double closeVol = NormalizeDouble(vol * InpPartialPct / 100.0, 2);
         double minLot = SymbolInfoDouble(_Symbol, SYMBOL_VOLUME_MIN);
         if(closeVol >= minLot && closeVol < vol)
         {
            trade.PositionClosePartial(ticket, closeVol);
            // Break-even + small buffer
            double be = openPrice;
            double point = SymbolInfoDouble(_Symbol, SYMBOL_POINT);
            if(type == POSITION_TYPE_BUY)
               be = openPrice + 5 * point;
            else
               be = openPrice - 5 * point;
            trade.PositionModify(ticket, be, tp);
            // Note: comment update not always possible; use BE as marker
         }
      }

      // Simple trail after 1.5R: SL follows at 1R behind price
      if(profitR >= 1.5)
      {
         double newSL;
         if(type == POSITION_TYPE_BUY)
         {
            newSL = current - risk;
            if(newSL > sl && newSL < current)
               trade.PositionModify(ticket, newSL, tp);
         }
         else
         {
            newSL = current + risk;
            if((sl == 0 || newSL < sl) && newSL > current)
               trade.PositionModify(ticket, newSL, tp);
         }
      }
   }
}

//+------------------------------------------------------------------+
// License check via WebRequest to /api/licenses/validate
// In MT5: Tools > Options > Expert Advisors > Allow WebRequest for:
//   your domain (e.g. http://localhost:3000 or https://yourdomain.com)
//+------------------------------------------------------------------+
void CheckLicense(bool force)
{
   if(StringLen(InpLicenseKey) < 8)
   {
      g_licensed = false;
      g_licenseError = "Missing license key";
      return;
   }

   string account = IntegerToString((long)AccountInfoInteger(ACCOUNT_LOGIN));
   string url = InpLicenseServer + "/api/licenses/validate";
   string headers = "Content-Type: application/json\r\n";
   string body = StringFormat("{\"key\":\"%s\",\"account\":\"%s\"}", InpLicenseKey, account);
   char post[], result[];
   string resultHeaders;
   StringToCharArray(body, post, 0, WHOLE_ARRAY, CP_UTF8);
   ArrayResize(post, ArraySize(post) - 1); // remove null

   ResetLastError();
   int code = WebRequest("POST", url, headers, 8000, post, result, resultHeaders);
   g_lastLicenseCheck = TimeCurrent();

   if(code == -1)
   {
      int err = GetLastError();
      g_licensed = false;
      g_licenseError = StringFormat("WebRequest failed err=%d. Allow URL in Tools>Options>EA", err);
      Print("MegaFXPro license: ", g_licenseError);
      return;
   }

   string response = CharArrayToString(result, 0, WHOLE_ARRAY, CP_UTF8);
   // Simple parse for "valid":true
   if(StringFind(response, "\"valid\":true") >= 0 || StringFind(response, "\"valid\": true") >= 0)
   {
      g_licensed = true;
      g_licenseError = "";
      Print("MegaFXPro: license valid for account ", account);
   }
   else
   {
      g_licensed = false;
      g_licenseError = response;
      if(StringLen(g_licenseError) > 200) g_licenseError = StringSubstr(g_licenseError, 0, 200);
      Print("MegaFXPro: license rejected – ", g_licenseError);
   }
}

//+------------------------------------------------------------------+
void OnChartEvent(const int id, const long &lparam, const double &dparam, const string &sparam)
{
}

//+------------------------------------------------------------------+
