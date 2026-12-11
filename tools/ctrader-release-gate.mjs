// Metadata preflight ONLY. Verify evidence and artifact hashes independently; never authorizes publication.
import fs from 'node:fs';
function validateManifest(m) {
  const errors=[];
  if(!m||typeof m!=="object"||Array.isArray(m)) return ["manifest must be an object"];
  if(!/^IFX-CTR-\d{3}$/.test(m.productId||"")) errors.push("invalid productId");
  if(!/^\d+\.\d+\.\d+$/.test(m.version||"")) errors.push("invalid release version");
  if(!/^[a-f0-9]{40,64}$/i.test(m.sourceCommit||"")) errors.push("invalid source commit");
  if(!["indicator","plugin","cbot"].includes(m.kind)) errors.push("invalid kind");
  if(m.stage!=="frozen") errors.push("candidate not frozen");
  if(m.openCritical!==0||m.openHigh!==0) errors.push("critical/high defects not zero");
  const days=m.kind==="cbot"?60:30;
  const start=Date.parse(m.forwardStart||""),end=Date.parse(m.forwardEnd||"");
  if(!Number.isFinite(start)||!Number.isFinite(end)||end> Date.now()||end-start<days*86400000) errors.push("insufficient documented forward testing dates");
  const required=["compile","unit","regression","stability","performance","forward","licenses","documentation","trial","storeCompliance","backupIntegrity","restoreRebuild","independentQA"];
  if(m.kind==="indicator") required.push("nonRepaintClosedBars","mtf");
  if(m.kind==="cbot") required.push("outOfSample","realisticCosts","drawdown","executionSafety");
  for(const name of required){
    const x=m.evidence?.[name];
    if(!x||x.version!==m.version||x.sourceCommit!==m.sourceCommit||!/^https:\/\//.test(x.url||"")||!/^[a-f0-9]{64}$/i.test(x.sha256||"")){errors.push("missing/mismatched evidence: "+name);continue;}
    if(x.status!=="PASS"&&!(["nonRepaintClosedBars","mtf"].includes(name)&&x.status==="NA"&&typeof x.reviewReason==="string"&&x.reviewReason.trim().length>=20)) errors.push("not passed: "+name);
  }
  if(m.backup?.private!==true||m.backup?.encrypted!==true||!/^https:\/\//.test(m.backup?.url||"")||!/^[a-f0-9]{64}$/i.test(m.backup?.archiveSha256||"")) errors.push("private encrypted backup metadata missing");
  return errors;
}
function selfTest(){
  const m={productId:"IFX-CTR-001",kind:"indicator",version:"1.0.0",sourceCommit:"a".repeat(40),stage:"frozen",openCritical:0,openHigh:0,forwardStart:"2025-01-01",forwardEnd:"2025-02-01",backup:{private:true,encrypted:true,url:"https://example.invalid/fixture",archiveSha256:"b".repeat(64)},evidence:{}};
  for(const name of ["compile","unit","regression","stability","performance","forward","licenses","documentation","trial","storeCompliance","backupIntegrity","restoreRebuild","independentQA","nonRepaintClosedBars","mtf"])m.evidence[name]={status:"PASS",version:m.version,sourceCommit:m.sourceCommit,url:"https://example.invalid/fixture",sha256:"c".repeat(64)};
  const cases=[["complete synthetic metadata",m,true],["empty",{},false],["open defect",{...m,openHigh:1},false],["short forward",{...m,forwardEnd:"2025-01-02"},false],["public backup",{...m,backup:{...m.backup,private:false}},false],["wrong commit",{...m,evidence:{...m.evidence,compile:{...m.evidence.compile,sourceCommit:"d".repeat(40)}}},false],["missing evidence",{...m,evidence:{}},false],["cbot without cbot evidence",{...m,kind:"cbot"},false]];
  for(const [name,input,expect] of cases)if((validateManifest(input).length===0)!==expect)throw Error("self test failed: "+name);
  return cases.length;
}
if(process.argv[2]==="--self-test"){console.log("Synthetic metadata tests passed: "+selfTest());}else{try{if(!process.argv[2])throw Error("Usage: node tools/ctrader-release-gate.mjs <private manifest>");const errors=validateManifest(JSON.parse(fs.readFileSync(process.argv[2],"utf8")));console.log(JSON.stringify({metadataPreflight:errors.length?"BLOCKED":"PASS",publicationAuthorized:false,errors},null,2));process.exitCode=errors.length?1:0;}catch(e){console.error(e.message);process.exitCode=1;}}
