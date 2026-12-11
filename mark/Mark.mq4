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
#property indicator_chart_window
#property indicator_buffers 4
#property indicator_color1 clrDeepSkyBlue
#property indicator_color2 clrOrange
#property indicator_color3 clrLimeGreen
#property indicator_color4 clrTomato
double ema[],sma[],buy[],sell[];
input int HistoryBars=300;
int OnInit(){
 if(MarkMode<0||MarkMode>4||HistoryBars<1)return INIT_PARAMETERS_INCORRECT;
 SetIndexBuffer(0,ema);SetIndexBuffer(1,sma);SetIndexBuffer(2,buy);SetIndexBuffer(3,sell);
 ArraySetAsSeries(ema,true);ArraySetAsSeries(sma,true);ArraySetAsSeries(buy,true);ArraySetAsSeries(sell,true);
 SetIndexStyle(0,DRAW_LINE);SetIndexLabel(0,"EMA20");SetIndexStyle(1,DRAW_LINE);SetIndexLabel(1,"SMA20");
 SetIndexStyle(2,DRAW_ARROW);SetIndexArrow(2,233);SetIndexLabel(2,"Mark BUY");
 SetIndexStyle(3,DRAW_ARROW);SetIndexArrow(3,234);SetIndexLabel(3,"Mark SELL");
 for(int j=0;j<4;j++)SetIndexEmptyValue(j,EMPTY_VALUE);
 IndicatorShortName("Mark v2");return INIT_SUCCEEDED;
}
int OnCalculate(const int rates_total,const int prev_calculated,const datetime &time[],const double &open[],const double &high[],const double &low[],const double &close[],const long &tick_volume[],const long &volume[],const int &spread[]){
 if(rates_total<61)return 0;
 ArraySetAsSeries(time,true);static datetime last=0;
 if(prev_calculated==rates_total&&last==time[0])return rates_total;
 int limit=(int)MathMin(HistoryBars,rates_total-60);
 if(prev_calculated==0||rates_total<prev_calculated){ArrayInitialize(ema,EMPTY_VALUE);ArrayInitialize(sma,EMPTY_VALUE);ArrayInitialize(buy,EMPTY_VALUE);ArrayInitialize(sell,EMPTY_VALUE);}
 else limit=(int)MathMin(limit,MathMax(1,rates_total-prev_calculated));
 last=time[0];ema[0]=EMPTY_VALUE;sma[0]=EMPTY_VALUE;buy[0]=EMPTY_VALUE;sell[0]=EMPTY_VALUE;
 for(int i=limit;i>=1;i--){ema[i]=E(i);sma[i]=S(i);buy[i]=EMPTY_VALUE;sell[i]=EMPTY_VALUE;MarkSetup r;
  if(Setup(i,r)){if(r.direction>0)buy[i]=Low[i]-0.2*r.atr;else sell[i]=High[i]+0.2*r.atr;}
 }
 MarkSetup latest;Setup(1,latest);DrawMark(latest);
 return rates_total;
}
void OnDeinit(const int reason){ClearMark();}
