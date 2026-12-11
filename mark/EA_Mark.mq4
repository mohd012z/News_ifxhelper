#property strict
// Mark v1 research: modes 0 classic, 1 SMA, 2 polarity, 3 reversal, 4 continuation.
input int MarkMode=0;
input bool StrictSR=true;
input string MarkInstance="A";
struct MarkSetup { int direction; double entry,sl,tp1,tp2,atr,zoneLow,zoneHigh; };
double E(int k){return iMA(NULL,0,20,0,MODE_EMA,PRICE_CLOSE,k);}
double S(int k){return iMA(NULL,0,20,0,MODE_SMA,PRICE_CLOSE,k);}
double A(int k){return iATR(NULL,0,14,k);}
double U(int k){if(MarkMode==1)return S(k);if(MarkMode==2||MarkMode==3)return MathMax(E(k),S(k));return E(k);}
double L(int k){if(MarkMode==1)return S(k);if(MarkMode==2||MarkMode==3)return MathMin(E(k),S(k));return E(k);}
bool Outside(int k,int d){return d>0?Close[k]>U(k):Close[k]<L(k);}
bool Touch(int k,int d){return Outside(k,d)&&(d>0?Low[k]<=U(k)+0.1*A(k):High[k]>=L(k)-0.1*A(k));}
bool Setup(int i,MarkSetup &r){
 r.direction=0;r.entry=0;r.sl=0;r.tp1=0;r.tp2=0;r.atr=0;r.zoneLow=0;r.zoneHigh=0;
 if(i<1||Bars<i+60||MarkMode<0||MarkMode>4)return false;
 int s=i+1;double v=A(s);if(v<=0)return false;
 for(int d=1;d>=-1;d-=2){
  double wick=d>0?MathMin(Open[s],Close[s])-Low[s]:High[s]-MathMax(Open[s],Close[s]);
  double body=MathAbs(Close[s]-Open[s]);
  bool engulf=d*(Close[s]-Open[s])>0&&d*(Close[s+1]-Open[s+1])<0&&(d>0?Open[s]<=Close[s+1]&&Close[s]>=Open[s+1]:Open[s]>=Close[s+1]&&Close[s]<=Open[s+1]);
  if(!Touch(s,d)||!((wick>=body&&wick>=0.15*v)||engulf)||!Outside(i,d)||d*(Close[i]-Open[i])<=0||d*(Close[i]-Close[s])<=0||d*(E(i)-E(s+4))<=0)continue;
  int ev=-1;double level=0;
  for(int k=s+1;k<=s+12;k++){
   if(MarkMode==3){if(Outside(k,d)&&(Outside(k+1,-d)||Outside(k+2,-d)||Outside(k+3,-d))){ev=k;level=d>0?U(k):L(k);break;}}
   else {double hi=High[k+1],lo=Low[k+1];for(int j=k+1;j<=k+6;j++){hi=MathMax(hi,High[j]);lo=MathMin(lo,Low[j]);}
    if(hi-lo<=6*A(k+1)&&Outside(k,d)&&(d>0?Close[k]>hi:Close[k]<lo)){ev=k;level=d>0?hi:lo;break;}}
  }
  if(ev<0)continue;
  bool failed=false;for(int j=ev-1;j>s;j--)if(d*(Close[j]-level)<-0.25*v)failed=true;if(StrictSR&&failed)continue;
  if(MarkMode==3){bool cross=false;for(int k=ev;k>=s;k--)if(d*(E(k)-S(k))>0&&d*(E(k+1)-S(k+1))<=0)cross=true;if(!cross)continue;}
  if(MarkMode==4){bool prior=false;for(int k=ev-1;k>s+1;k--)if(Touch(k,d)&&!Touch(k-1,d))prior=true;if(!prior)continue;}
  double zl=L(s)-0.1*v,zh=U(s)+0.1*v,ol=MathMax(zl,level-0.35*v),oh=MathMin(zh,level+0.35*v);
  bool overlap=ol<=oh;
  if(StrictSR&&(!overlap||(d>0?Low[s]<zl-0.5*v:High[s]>zh+0.5*v)||d*(Close[i]-Close[s])<0.1*v))continue;
  double entry=(d>0?High[i]:Low[i])+d*0.05*v;
  double sl=(d>0?MathMin(MathMin(Low[s],Low[i]),zl):MathMax(MathMax(High[s],High[i]),zh))-d*0.1*v;
  if(StrictSR&&d*(entry-(d>0?zh:zl))>1.5*v)continue;
  double risk=d*(entry-sl);if(risk<=0||risk>3*v)continue;
  r.zoneLow=overlap?ol:zl;r.zoneHigh=overlap?oh:zh;r.direction=d;r.entry=entry;r.sl=sl;r.tp1=entry+d*risk;r.tp2=entry+d*2*risk;r.atr=v;return true;
 }
 return false;
}
string MarkPrefix(){return "MARK_"+MarkInstance+"_"+IntegerToString(ChartID())+"_"+MQLInfoString(MQL_PROGRAM_NAME)+"_";}
void ClearMark(){string p=MarkPrefix();ObjectDelete(0,p+"Zone");ObjectDelete(0,p+"Entry");ObjectDelete(0,p+"SL");ObjectDelete(0,p+"TP1");ObjectDelete(0,p+"TP2");}
void MarkLine(string name,double price,color col){string p=MarkPrefix()+name;ObjectCreate(0,p,OBJ_HLINE,0,0,price);ObjectSetInteger(0,p,OBJPROP_COLOR,col);ObjectSetInteger(0,p,OBJPROP_STYLE,STYLE_DASH);ObjectSetInteger(0,p,OBJPROP_SELECTABLE,false);ObjectSetString(0,p,OBJPROP_TEXT,name);}
void DrawMark(MarkSetup &r){ClearMark();if(r.direction==0)return;
 string p=MarkPrefix()+"Zone";ObjectCreate(0,p,OBJ_RECTANGLE,0,Time[2],r.zoneLow,Time[0]+PeriodSeconds(),r.zoneHigh);
 ObjectSetInteger(0,p,OBJPROP_COLOR,r.direction>0?clrGreen:clrRed);ObjectSetInteger(0,p,OBJPROP_BACK,true);ObjectSetInteger(0,p,OBJPROP_FILL,true);ObjectSetInteger(0,p,OBJPROP_SELECTABLE,false);
 MarkLine("Entry",r.entry,clrGold);MarkLine("SL",r.sl,clrTomato);MarkLine("TP1",r.tp1,clrLimeGreen);MarkLine("TP2",r.tp2,clrLimeGreen);ChartRedraw();}
// Signal mode outside Strategy Tester. Explicit opt-in for tester orders only.
input bool EnableTesterOrders=false;
input double RiskPercent=0.25;
input double MaxSpreadATR=0.15;
input int Magic=20261212;
datetime last=0;
int OnInit(){if(MarkMode<0||MarkMode>4||Magic<=0||StringLen(MarkInstance)==0||RiskPercent<=0||RiskPercent>1||MaxSpreadATR<=0)return INIT_PARAMETERS_INCORRECT;return INIT_SUCCEEDED;}
bool OwnOrder(){return OrderSymbol()==Symbol()&&OrderMagicNumber()==Magic;}
bool Existing(){for(int i=OrdersTotal()-1;i>=0;i--)if(OrderSelect(i,SELECT_BY_POS,MODE_TRADES)&&OwnOrder())return true;return false;}
void CancelPending(){for(int i=OrdersTotal()-1;i>=0;i--)if(OrderSelect(i,SELECT_BY_POS,MODE_TRADES)&&OwnOrder()&&(OrderType()==OP_BUYSTOP||OrderType()==OP_SELLSTOP)){ResetLastError();if(!OrderDelete(OrderTicket()))Print("Mark cancel failed ",GetLastError());}}
void OnTick(){
 if(Bars<61||Time[0]==last)return;
 bool first=(last==0);last=Time[0];
 if(IsTesting()&&EnableTesterOrders)CancelPending();
 MarkSetup r;bool ok=Setup(1,r);DrawMark(r);
 if(!ok){Comment("EA Mark | WAIT | research only");return;}
 string side=r.direction>0?"BUY":"SELL";
 Comment("EA Mark | ",side," SETUP | entry ",DoubleToString(r.entry,Digits)," SL ",DoubleToString(r.sl,Digits)," TP1 ",DoubleToString(r.tp1,Digits)," TP2 ",DoubleToString(r.tp2,Digits)," | tester only");
 Print("Mark ",side," setup ",TimeToString(Time[1]));
 if(first||!IsTesting()||!EnableTesterOrders||Existing())return;
 RefreshRates();if(Ask-Bid>MaxSpreadATR*r.atr)return;
 double tickSize=SymbolInfoDouble(Symbol(),SYMBOL_TRADE_TICK_SIZE),tickValue=SymbolInfoDouble(Symbol(),SYMBOL_TRADE_TICK_VALUE);
 if(tickSize<=0||tickValue<=0)return;
 double entry=NormalizeDouble((r.direction>0?MathCeil(r.entry/tickSize):MathFloor(r.entry/tickSize))*tickSize,Digits);
 double sl=NormalizeDouble((r.direction>0?MathFloor(r.sl/tickSize):MathCeil(r.sl/tickSize))*tickSize,Digits);
 double risk=r.direction*(entry-sl);if(risk<=0||risk>3*r.atr)return;
 double rawTp=entry+r.direction*2*risk;
 double tp=NormalizeDouble((r.direction>0?MathCeil(rawTp/tickSize):MathFloor(rawTp/tickSize))*tickSize,Digits);
 double stop=MarketInfo(Symbol(),MODE_STOPLEVEL)*Point;
 if((r.direction>0?entry-Ask:Bid-entry)<=stop||MathAbs(entry-sl)<=stop||MathAbs(tp-entry)<=stop)return;
 double step=MarketInfo(Symbol(),MODE_LOTSTEP),minLot=MarketInfo(Symbol(),MODE_MINLOT),maxLot=MarketInfo(Symbol(),MODE_MAXLOT);
 if(tickSize<=0||tickValue<=0||step<=0||minLot<=0||MathAbs(entry-sl)<=0)return;
 double lots=MathFloor(MathMin(maxLot,AccountEquity()*RiskPercent/100.0/(MathAbs(entry-sl)/tickSize*tickValue))/step)*step;
 lots=NormalizeDouble(lots,8);if(lots<minLot)return;
 int cmd=r.direction>0?OP_BUYSTOP:OP_SELLSTOP;
 if(AccountFreeMarginCheck(Symbol(),r.direction>0?OP_BUY:OP_SELL,lots)<=0)return;
 datetime expiry=Time[0]+PeriodSeconds();
 ResetLastError();int ticket=OrderSend(Symbol(),cmd,lots,entry,0,sl,tp,"EA Mark tester",Magic,expiry,clrNONE);
 if(ticket<0)Print("Mark order rejected ",GetLastError());
}
void OnDeinit(const int reason){if(IsTesting()&&EnableTesterOrders)CancelPending();ClearMark();Comment("");}
