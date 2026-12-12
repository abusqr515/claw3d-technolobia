'use strict';
const disabled = {available:false,reason:'isolated_environment',message:'غير متاح في هذه البيئة'};
const allow = new Map([
  ['/office-control',new Set(['GET','HEAD'])],
  ['/api/office/work-state',new Set(['GET'])],
  ['/api/office/work-review',new Set(['POST'])],
  ['/api/office/reviewer-login',new Set(['POST'])],
  ['/api/office/reviewer-session',new Set(['GET','DELETE'])],
  ['/access',new Set(['GET','HEAD'])],
  ['/login',new Set(['GET','HEAD'])],
  ['/api/login',new Set(['POST'])],
  ['/favicon.ico',new Set(['GET','HEAD'])],
]);
function gateDecision(raw,method){
  const path=String(raw??'').split('?')[0];
  if (allow.get(path)?.has(method)) return true;
  return (method==='GET'||method==='HEAD') && /^\/_next\/static\/[A-Za-z0-9_./\-]+$/.test(path) && !path.includes('..') && !path.includes('//');
}
function shouldIsolate(env){return env.OFFICE_ISOLATED_STAGING==='1'||env.RENDER_GIT_BRANCH==='staging';}
module.exports={disabled,gateDecision,shouldIsolate};
