#property strict
#property version "1.00"
#property description "IFXHelper read-only MT5 quote and OHLC bridge. No order execution."
input string IngestUrl="https://ifxhelper.trade/api/mt5/ingest";
input string IngestToken="";
input string CanonicalSymbol="XAUUSD";
input string BrokerSymbol="";  // empty = chart symbol; exact broker symbol incl. suffix
input int IntervalSeconds=10;
input int HistoryBars=240;
ENUM_TIMEFRAMES tf[]={PERIOD_M1,PERIOD_M2,PERIOD_M3,PERIOD_M4,PERIOD_M5,PERIOD_M6,PERIOD_M10,PERIOD_M12,PERIOD_M15,PERIOD_M20,PERIOD_M30,PERIOD_H1,PERIOD_H2,PERIOD_H3,PERIOD_H4,PERIOD_H6,PERIOD_H8,PERIOD_H12,PERIOD_D1,PERIOD_W1,PERIOD_MN1};
string names[]={"M1","M2","M3","M4","M5","M6","M10","M12","M15","M20","M30","H1","H2","H3","H4","H6","H8","H12","D1","W1","MN1"};
string sym;
int cursor=0,failures=0,digits=0;
ulong nextSend=0;
string JsonString(string s){
   StringReplace(s,"\\","\\\\"); StringReplace(s,"\"","\\\"");
   StringReplace(s,"\r","\\r"); StringReplace(s,"\n","\\n"); StringReplace(s,"\t","\\t");
   return "\""+s+"\"";
}
string Num(double x){return DoubleToString(x,digits);}
string BarArray(ENUM_TIMEFRAMES period,int count){
   MqlRates rates[]; ArraySetAsSeries(rates,false);
   int n=CopyRates(sym,period,0,count,rates);
   if(n<=0)return "";
   string out="[";
   for(int i=0;i<n;i++){
      if(rates[i].time<=0 || rates[i].low<=0) return "";
      if(i>0)out+=",";
      out+="{\"t\":"+IntegerToString((long)rates[i].time*1000)
          +",\"o\":"+Num(rates[i].open)+",\"h\":"+Num(rates[i].high)
          +",\"l\":"+Num(rates[i].low)+",\"c\":"+Num(rates[i].close)
          +",\"v\":"+IntegerToString(rates[i].tick_volume)+"}";
   }
   return out+"]";
}
int OnInit(){
   if(StringFind(IngestUrl,"https://")!=0 || StringLen(IngestToken)<32 ||
      IntervalSeconds<10 || IntervalSeconds>120 || HistoryBars<50 || HistoryBars>240 ||
      StringLen(CanonicalSymbol)<3 || StringLen(CanonicalSymbol)>16) {
      Print("IFX bridge: configure HTTPS URL, secret token, interval 10–120s, history 50–240."); return INIT_PARAMETERS_INCORRECT;
   }
   sym=BrokerSymbol==""?_Symbol:BrokerSymbol;
   if(!SymbolSelect(sym,true)){Print("IFX bridge: symbol selection failed");return INIT_FAILED;}
   digits=(int)SymbolInfoInteger(sym,SYMBOL_DIGITS);
   if(digits<0 || digits>12)return INIT_FAILED;
   if(!EventSetTimer(1))return INIT_FAILED;
   Print("IFX bridge ready (read-only). Allow endpoint in Tools > Options > Expert Advisors.");
   return INIT_SUCCEEDED;
}
void OnDeinit(const int reason){EventKillTimer();}
void OnTimer(){
   ulong now=GetTickCount64();
   if(now<nextSend)return;
   nextSend=now+(ulong)IntervalSeconds*1000;
   if(!TerminalInfoInteger(TERMINAL_CONNECTED))return;
   MqlTick tick;
   if(!SymbolInfoTick(sym,tick) || tick.time_msc<=0 || tick.bid<=0 || tick.ask<tick.bid)return;
   string frames="{";
   int included=0;
   for(int i=0;i<ArraySize(tf);i++){
      string bars=BarArray(tf[i],2);
      if(bars=="")continue;
      if(included>0)frames+=",";
      frames+=JsonString(names[i])+":"+bars; included++;
   }
   frames+="}";
   if(included==0)return;
   string history=BarArray(tf[cursor],HistoryBars);
   string body="{\"version\":1,\"symbol\":"+JsonString(CanonicalSymbol)
      +",\"brokerSymbol\":"+JsonString(sym)
      +",\"broker\":"+JsonString(AccountInfoString(ACCOUNT_SERVER))
      +",\"quote\":{\"bid\":"+Num(tick.bid)+",\"ask\":"+Num(tick.ask)
      +",\"tickTime\":"+IntegerToString(tick.time_msc)+"},\"frames\":"+frames;
   if(history!="")body+=",\"history\":{\"tf\":"+JsonString(names[cursor])+",\"bars\":"+history+"}";
   body+="}";
   char payload[],reply[]; string replyHeaders;
   int len=StringToCharArray(body,payload,0,WHOLE_ARRAY,CP_UTF8);
   if(len<2)return;
   ArrayResize(payload,len-1);
   string headers="Content-Type: application/json\r\nAuthorization: Bearer "+IngestToken+"\r\n";
   ResetLastError();
   int code=WebRequest("POST",IngestUrl,headers,5000,payload,reply,replyHeaders);
   if(code>=200 && code<300){failures=0;cursor=(cursor+1)%ArraySize(tf);}
   else {
      failures=MathMin(failures+1,4);
      int delay=(int)MathMin(120,IntervalSeconds*MathPow(2,failures));
      nextSend=GetTickCount64()+(ulong)delay*1000;
      Print("IFX bridge send failed HTTP=",code," MQL=",GetLastError()," retry seconds=",delay);
   }
}
