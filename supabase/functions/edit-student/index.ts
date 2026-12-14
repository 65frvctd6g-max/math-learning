// Supabase Edge Function: edit-student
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
  if(teacher?.role!=='teacher')return reply(403,{error:'선생님만 수정할 수 있습니다.'})
  const body=await req.json().catch(()=>null)
  const {student,action}=body||{}
  if(typeof student!=='string'||!uuid.test(student)||student===actor)return reply(400,{error:'학생을 다시 선택해 주세요.'})
  const scoped=createClient(url,Deno.env.get('SUPABASE_ANON_KEY'),{global:{headers:{Authorization:'Bearer '+token}},auth:{persistSession:false,autoRefreshToken:false}})
  const target=data(await scoped.from('profiles').select('id,name,grade,role').eq('id',student).eq('role','student').maybeSingle())
  if(target?.role!=='student')return reply(403,{error:'수정할 수 없는 계정입니다.'})
  const conflict=()=>reply(409,{error:'계정 정보가 바뀌었습니다. 새로고침 후 다시 시도해 주세요.'})
  if(action==='profile'){
   const name=typeof body.name==='string'?body.name.trim():''
   const grade=typeof body.grade==='string'?body.grade.trim():''
   if(!name||!grade||name.length>50||grade.length>30)return reply(400,{error:'학생 이름과 학년 / 반을 확인해 주세요.'})
   if(body.oldName!==target.name||body.oldGrade!==target.grade)return conflict()
   let q=admin.from('profiles').update({name,grade}).eq('id',student).eq('role','student')
   for(const k of ['name','grade'])q=target[k]==null?q.is(k,null):q.eq(k,target[k])
   const saved=data(await q.select('id').maybeSingle())
   return saved?reply(200,{success:true}):conflict()
  }
  const user=data(await admin.auth.admin.getUserById(student)).user
  const domain='@students.example.com'
  if(!user?.email?.endsWith(domain))return reply(400,{error:'학원에서 생성한 학생 아이디만 변경할 수 있습니다.'})
  const current=user.email.slice(0,-domain.length)
  if(action==='read')return reply(200,{success:true,username:current})
  if(action!=='login'||body.previous!==current)return conflict()
  const {username,password}=body
  if(typeof username!=='string'||!/^[a-z0-9_]{4,30}$/.test(username))return reply(400,{error:'아이디는 영문 소문자, 숫자, 밑줄 4~30자로 입력해 주세요.'})
  const update={}
  if(username!==current)Object.assign(update,{email:username+domain,email_confirm:true})
  if(password!==undefined){
   if(typeof password!=='string'||!password.trim()||password.length<10||new TextEncoder().encode(password).length>72)return reply(400,{error:'새 비밀번호는 10자 이상, 72바이트 이내로 입력해 주세요.'})
   Object.assign(update,{password})
  }
  if(!Object.keys(update).length)return reply(400,{error:'변경할 내용을 입력해 주세요.'})
  const result=await admin.auth.admin.updateUserById(student,update)
  if(result.error){
   const duplicate=['email_exists','user_already_exists'].includes(result.error.code)
   return reply(400,{error:duplicate?'이미 사용 중인 아이디입니다.':'아이디 중복 여부와 새 비밀번호 조건을 확인해 주세요.'})
  }
  return reply(200,{success:true})
 }catch{return reply(500,{error:'수정 결과를 확인할 수 없습니다. 명단을 새로고침해 주세요.'})}
}
Deno.serve(handle)
