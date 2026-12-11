using System;
using System.Linq;
using cAlgo.API;
using cAlgo.API.Indicators;
namespace cAlgo.Robots
{
 [Robot(TimeZone=TimeZones.UTC,AccessRights=AccessRights.None)]
 public class EA_Mark : Robot
 {
  [Parameter("Method 0-4",DefaultValue=0,MinValue=0,MaxValue=4)] public int Mode {get;set;}
  [Parameter("Strict S/R",DefaultValue=true)] public bool Strict {get;set;}
  [Parameter("Backtest Orders",DefaultValue=false)] public bool TestOrders {get;set;}
  [Parameter("Enable cBot Execution",DefaultValue=false)] public bool EnableCBotExecution {get;set;}
  [Parameter("Allow Real Money",DefaultValue=false)] public bool AllowRealMoney {get;set;}
  [Parameter("Risk %",DefaultValue=0.25,MinValue=0.01,MaxValue=1)] public double Risk {get;set;}
  [Parameter("Max spread / ATR",DefaultValue=0.15,MinValue=0.01,MaxValue=0.5)] public double SpreadRatio {get;set;}
  [Parameter("Unique instance label",DefaultValue="Mark-A")] public string Label {get;set;}
  private ExponentialMovingAverage ema;
  private SimpleMovingAverage sma;
  private AverageTrueRange atr;
  private string prefix;
  private bool IsBacktest => RunningMode==RunningMode.SilentBacktesting || RunningMode==RunningMode.VisualBacktesting || RunningMode==RunningMode.Optimization;
  private bool CanTrade => IsBacktest ? TestOrders : RunningMode==RunningMode.RealTime && EnableCBotExecution && (!Account.IsLive || AllowRealMoney);
  private string ExecutionStatus => !CanTrade ? "SIGNAL ONLY" : IsBacktest ? "BACKTEST" : Account.IsLive ? "LIVE ACCOUNT ENABLED" : "DEMO EXECUTION";
  protected override void OnStart(){
   if(string.IsNullOrWhiteSpace(Label)||Mode<0||Mode>4||Risk<=0||Risk>1||SpreadRatio<=0){Stop();return;}
   prefix="MARK-"+Label+"-"+SymbolName+"-"+TimeFrame;
   ema=Indicators.ExponentialMovingAverage(Bars.ClosePrices,20);
   sma=Indicators.SimpleMovingAverage(Bars.ClosePrices,20);
   atr=Indicators.AverageTrueRange(14,MovingAverageType.WilderSmoothing);
   Print("EA MARK | {0} | {1}",ExecutionStatus,SymbolName);
  }
  double E(int k)=>ema.Result[k]; double S(int k)=>sma.Result[k]; double A(int k)=>atr.Result[k];
  double O(int k)=>Bars.OpenPrices[k]; double H(int k)=>Bars.HighPrices[k]; double L(int k)=>Bars.LowPrices[k]; double C(int k)=>Bars.ClosePrices[k];
  double U(int k)=>Mode==1?S(k):Mode==2||Mode==3?Math.Max(E(k),S(k)):E(k);
  double D(int k)=>Mode==1?S(k):Mode==2||Mode==3?Math.Min(E(k),S(k)):E(k);
  bool Outside(int k,int d)=>d>0?C(k)>U(k):C(k)<D(k);
  bool Touch(int k,int d)=>Outside(k,d)&&(d>0?L(k)<=U(k)+.1*A(k):H(k)>=D(k)-.1*A(k));
  class Plan {public int Dir;public double Entry,SL,TP1,TP2,Low,High,Atr;public int Signal;}
  double Grid(double price,bool up)=>Math.Round((up?Math.Ceiling(price/Symbol.TickSize):Math.Floor(price/Symbol.TickSize))*Symbol.TickSize,Symbol.Digits);
  Plan Scan(int i){
   if(i<59)return null;
   int s=i-1;double v=A(s);if(!(v>0))return null;
   foreach(int d in new[]{1,-1}){
    double wick=d>0?Math.Min(O(s),C(s))-L(s):H(s)-Math.Max(O(s),C(s));
    double body=Math.Abs(C(s)-O(s));
    bool engulf=d*(C(s)-O(s))>0&&d*(C(s-1)-O(s-1))<0&&(d>0?O(s)<=C(s-1)&&C(s)>=O(s-1):O(s)>=C(s-1)&&C(s)<=O(s-1));
    if(!Touch(s,d)||!((wick>=body&&wick>=.15*v)||engulf)||!Outside(i,d)||d*(C(i)-O(i))<=0||d*(C(i)-C(s))<=0||d*(E(i)-E(s-4))<=0)continue;
    int ev=-1;double level=0;
    for(int k=s-1;k>=s-12;k--){
     if(Mode==3){if(Outside(k,d)&&Enumerable.Range(1,3).Any(j=>Outside(k-j,-d))){ev=k;level=d>0?U(k):D(k);break;}}
     else {double hi=double.NegativeInfinity,lo=double.PositiveInfinity;
      for(int j=k-6;j<k;j++){hi=Math.Max(hi,H(j));lo=Math.Min(lo,L(j));}
      if(hi-lo<=6*A(k-1)&&Outside(k,d)&&(d>0?C(k)>hi:C(k)<lo)){ev=k;level=d>0?hi:lo;break;}
     }
    }
    if(ev<0)continue;
    if(Strict&&Enumerable.Range(ev+1,s-ev-1).Any(k=>d*(C(k)-level)<-.25*v))continue;
    if(Mode==3&&!Enumerable.Range(ev,s-ev+1).Any(k=>d*(E(k)-S(k))>0&&d*(E(k-1)-S(k-1))<=0))continue;
    if(Mode==4&&!Enumerable.Range(ev+1,Math.Max(0,s-ev-2)).Any(k=>Touch(k,d)&&!Touch(k+1,d)))continue;
    double zl=D(s)-.1*v,zh=U(s)+.1*v,ol=Math.Max(zl,level-.35*v),oh=Math.Min(zh,level+.35*v);
    bool overlap=ol<=oh;
    if(Strict&&(!overlap||(d>0?L(s)<zl-.5*v:H(s)>zh+.5*v)||d*(C(i)-C(s))<.1*v))continue;
    double entry=Grid((d>0?H(i):L(i))+d*.05*v,d>0);
    double sl=Grid((d>0?Math.Min(Math.Min(L(s),L(i)),zl):Math.Max(Math.Max(H(s),H(i)),zh))-d*.1*v,d<0);
    double risk=d*(entry-sl);
    if(!(risk>0&&risk<=3*v)||Strict&&d*(entry-(d>0?zh:zl))>1.5*v)continue;
    return new Plan{Dir=d,Entry=entry,SL=sl,TP1=Grid(entry+d*risk,d>0),TP2=Grid(entry+d*2*risk,d>0),Low=overlap?ol:zl,High=overlap?oh:zh,Atr=v,Signal=s};
   }
   return null;
  }
  void Clear(){if(Chart==null||string.IsNullOrEmpty(prefix))return;foreach(var suffix in new[]{"zone","entry","sl","tp1","tp2"})Chart.RemoveObject(prefix+suffix);}
  void Draw(Plan p,int i){
   if(Chart==null||RunningMode==RunningMode.SilentBacktesting||RunningMode==RunningMode.Optimization)return;
   Clear();if(p==null){Chart.DrawStaticText(prefix+"status","EA Mark | WAIT | "+ExecutionStatus,VerticalAlignment.Top,HorizontalAlignment.Right,Color.Gray);return;}
   var col=p.Dir>0?Color.Green:Color.Red;
   var rect=Chart.DrawRectangle(prefix+"zone",p.Signal,p.Low,i+1,p.High,Color.FromArgb(60,col));rect.IsFilled=true;
   Chart.DrawHorizontalLine(prefix+"entry",p.Entry,Color.Gold);
   Chart.DrawHorizontalLine(prefix+"sl",p.SL,Color.Red);
   Chart.DrawHorizontalLine(prefix+"tp1",p.TP1,Color.Green);
   Chart.DrawHorizontalLine(prefix+"tp2",p.TP2,Color.Green);
   Chart.DrawStaticText(prefix+"status",(p.Dir>0?"BUY STOP":"SELL STOP")+" | "+ExecutionStatus,VerticalAlignment.Top,HorizontalAlignment.Right,col);
  }
  bool CancelOwn(){
   bool ok=true;
   foreach(var order in PendingOrders.Where(o=>o.Label==prefix&&o.SymbolName==SymbolName).ToArray()){
    var result=CancelPendingOrder(order);if(!result.IsSuccessful){Print("Cancel failed: {0}",result.Error);ok=false;}
   }return ok;
  }
  protected override void OnBarClosed(){
   bool can=CanTrade;bool cleared=!can||CancelOwn();
   int i=Bars.Count-1;var p=Scan(i);Draw(p,i);
   if(p==null||!can||!cleared||Positions.Any(x=>x.Label==prefix&&x.SymbolName==SymbolName)||PendingOrders.Any(x=>x.Label==prefix&&x.SymbolName==SymbolName))return;
   if(Symbol.Ask-Symbol.Bid>SpreadRatio*p.Atr||(p.Dir>0?p.Entry<=Symbol.Ask:p.Entry>=Symbol.Bid))return;
   double pips=Math.Abs(p.Entry-p.SL)/Symbol.PipSize;
   if(!(pips>0))return;
   double volume=Symbol.NormalizeVolumeInUnits(Math.Min(Symbol.VolumeInUnitsMax,Symbol.VolumeForFixedRisk(Account.Equity*Risk/100,pips,RoundingMode.Down)),RoundingMode.Down);
   if(double.IsNaN(volume)||double.IsInfinity(volume)||volume<Symbol.VolumeInUnitsMin)return;
   // One-bar validity: cancelled before next signal; server expiry uses observed prior interval only for normal intraday gaps.
   var span=Bars.OpenTimes[i]-Bars.OpenTimes[i-1];
   if(span<=TimeSpan.Zero||span>TimeSpan.FromDays(1))return;
   var result=PlaceStopOrder(p.Dir>0?TradeType.Buy:TradeType.Sell,SymbolName,volume,p.Entry,prefix,p.SL,p.TP2,ProtectionType.Absolute,Server.Time.Add(span));
   Print("MARK {0} order {1}: {2}",ExecutionStatus,result.IsSuccessful,result.Error);
  }
  protected override void OnStop(){if(CanTrade&&!string.IsNullOrEmpty(prefix))CancelOwn();Clear();if(Chart!=null&&!string.IsNullOrEmpty(prefix))Chart.RemoveObject(prefix+"status");}
 }
}
