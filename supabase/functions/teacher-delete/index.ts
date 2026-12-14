// Supabase Edge Function: teacher-delete
import { createClient } from 'npm:@supabase/supabase-js@2'
const headers={
 'Access-Control-Allow-Origin':'https://65frvctd6g-max.github.io',
 'Access-Control-Allow-Headers':'authorization, apikey, x-client-info, content-type',
 'Access-Control-Allow-Methods':'POST, OPTIONS',
 'Content-Type':'application/json'
}
const reply=(status,body)=>new Response(JSON.stringify(body),{status,headers})
function data(result){
 if(result.error)throw result.error
 return result.data
}
const uuid=/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i
async function handle(req){
 if(req.method==='OPTIONS')return new Response('ok',{headers})
 if(req.method!=='POST')return reply(405,{error:'POST only'})
 const token=req.headers.get('Authorization')?.match(/^Bearer (.+)$/i)?.[1]
 if(!token)return reply(401,{error:'다시 로그인해 주세요.'})
 try{
  const url=Deno.env.get('SUPABASE_URL')
  const admin=createClient(url,Deno.env.get('SUPABASE_SERVICE_ROLE_KEY'),{auth:{persistSession:false,autoRefreshToken:false}})
  const auth=await admin.auth.getUser(token)
  const actor=auth.data?.user?.id
  if(auth.error||!actor)return reply(401,{error:'다시 로그인해 주세요.'})
  const teacher=data(await admin.from('profiles').select('role').eq('id',actor).maybeSingle())
  if(teacher?.role!=='teacher')return reply(403,{error:'선생님만 삭제할 수 있습니다.'})
  const body=await req.json().catch(()=>null)
  // Contradictory predicates guarantee zero matching rows. Check access before touching storage.
  async function checkAccess(table){
   data(await admin.from(table).delete().eq('id',actor).neq('id',actor).select('id'))
  }
  if(body?.kind==='ready'){
   await checkAccess('wrong_answers')
   await checkAccess('profiles')
   return reply(200,{success:true})
  }
  const {kind,student,id}=body||{}
  if(!['answer','account'].includes(kind)||typeof student!=='string'||!uuid.test(student)||student===actor)
   return reply(400,{error:'잘못된 대상입니다.'})
  const scoped=createClient(url,Deno.env.get('SUPABASE_ANON_KEY'),{global:{headers:{Authorization:'Bearer '+token}},auth:{persistSession:false,autoRefreshToken:false}})
  const target=data(await scoped.from('profiles').select('id,role').eq('id',student).eq('role','student').maybeSingle())
  if(target?.role!=='student')return reply(403,{error:'학생 명단을 새로고침해 주세요.'})
  await checkAccess('wrong_answers')
  if(kind==='account')await checkAccess('profiles')
  const bucket=admin.storage.from('wrong-answer-images')
  if(kind==='answer'){
   if(!/^(?:[0-9]{1,20}|[a-f0-9-]{36})$/i.test(String(id))||!['string','number'].includes(typeof id))
    return reply(400,{error:'문제 번호를 다시 확인해 주세요.'})
   const row=data(await scoped.from('wrong_answers').select('id,image_path,student_memo').eq('student_id',student).eq('id',id).maybeSingle())
   if(!row)return reply(404,{error:'해당 오답을 찾지 못했습니다.'})
   const paths=[row.image_path]
   if(row.student_memo?.startsWith('math-v2:')){
    const meta=JSON.parse(row.student_memo.slice(8))
    paths.push(meta.solution)
   }
   const files=[...new Set(paths.filter(Boolean))]
   if(files.some(path=>typeof path!=='string'||!path.startsWith(student+'/')||!uuid.test(path.slice(student.length+1))))
    return reply(409,{error:'사진 경로 확인이 필요해 삭제하지 않았습니다.'})
   if(files.length)data(await bucket.remove(files))
   const removed=data(await admin.from('wrong_answers').delete().eq('student_id',student).eq('id',id).select('id').maybeSingle())
   if(!removed)return reply(409,{error:'오답 목록을 다시 확인해 주세요.'})
  }else{
   const ids=[]
   for(let offset=0;;offset+=400){
    const batch=data(await admin.from('wrong_answers').select('id').eq('student_id',student).order('id').range(offset,offset+399))
    ids.push(...batch.map(r=>String(r.id)))
    if(batch.length<400)break
   }
   if(!Array.isArray(body.expected)||JSON.stringify(ids.sort())!==JSON.stringify(body.expected))
    return reply(409,{error:'오답 목록이 변경되었어요. 다시 확인해 주세요.'})
   for(let page=0;;page++){
    const files=data(await bucket.list(student,{limit:100,offset:0}))
    if(!files.length)break
    if(page>=100||files.some(f=>!f.id||!uuid.test(f.name)))
     return reply(409,{error:'학생 사진 폴더를 확인해 주세요. 일부 사진이 이미 삭제됐을 수 있습니다.'})
    data(await bucket.remove(files.map(f=>student+'/'+f.name)))
   }
   for(let i=0;i<ids.length;i+=100){
    const part=ids.slice(i,i+100)
    const removed=data(await admin.from('wrong_answers').delete().eq('student_id',student).in('id',part).select('id'))
    if(removed.length!==part.length)return reply(409,{error:'오답 삭제 결과를 다시 확인해 주세요.'})
   }
   if(data(await admin.from('wrong_answers').select('id').eq('student_id',student).limit(1)).length)
    return reply(409,{error:'새 오답이 있어 계정 삭제를 중단했습니다.'})
   data(await admin.auth.admin.deleteUser(student))
   data(await admin.from('profiles').delete().eq('role','student').eq('id',student))
  }
  return reply(200,{success:true})
 }catch(e){
  console.error('teacher-delete',e?.code||e?.name)
  if(e?.code==='42501')return reply(500,{error:'삭제 서버의 데이터베이스 권한을 확인해 주세요. 다시 삭제하지 마세요.'})
  return reply(500,{error:'삭제 처리가 완료되지 않았습니다. 사진과 목록을 다시 확인해 주세요.'})
 }
}
Deno.serve(handle)

