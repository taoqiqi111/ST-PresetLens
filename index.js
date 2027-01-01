import {plan,signature,encode,ask} from './batches.js';
import {groupData,catalog,scan} from './engine.js?v=1.2.0';

function el(tag,text,cls){
    const n=document.createElement(tag);
    if(text)n.textContent=text;
    if(cls)n.className=cls;
    return n;
}
const panel=el('dialog');
panel.id='plens';
panel.innerHTML='<header><strong>预设透镜</strong><button data-close>关闭</button></header>'+
'<section><b data-name></b><div class="tools"><button data-mode>重复检查</button><button data-mode>条目管理</button></div>'+
'<div class="tools" data-check><label><input type="checkbox"> 包含关闭及未排序</label><select aria-label="相似度"><option value=".68">相似度 ≥ 68%</option><option value=".5">相似度 ≥ 50%</option><option value=".85">相似度 ≥ 85%</option></select><button data-run>重新扫描</button><button data-ai>AI 语义复核</button></div>'+
'<div class="tools"><input type="search" placeholder="搜索名称、分组或正文"><select data-group aria-label="分组"></select><select data-filter aria-label="结果类型"><option value="">全部结果</option><option>正文相同</option><option>文本相似</option><option>局部重合</option><option>功能相近</option><option>AI 复核</option></select></div>'+
'<div data-edit hidden><div class="tools"><button data-select>全选筛选项</button><button data-clear>清空选择</button><small data-count></small></div><div class="tools"><input placeholder="名称前缀"><input placeholder="名称后缀"><button data-rename>预览改名</button></div><small>包含关闭及未排序条目。系统、占位和标识异常条目仅供查看。</small></div>'+
'<p role="status"></p><main></main></section>';
const $=s=>panel.querySelector(s);
const all=$('[type=checkbox]'),level=$('select'),filter=$('[data-filter]'),query=$('[type=search]'),msg=$('p'),list=$('main'),ai=$('[data-ai]');
let rows=[],entries=[],revision=0,snapshot='',pending=false;
const group=$('[data-group]'),tabs=[...panel.querySelectorAll('[data-mode]')],selected=new Set();
const [pre,post]=panel.querySelectorAll('[data-edit] input');
let items=[],managing=false,stamp='',saving=false,visible=[];
const context=()=>SillyTavern.getContext();
function grouping(s){
    const c=context(),name=s?.preset_settings_openai;
    let saved;
    try{
        const manager=c.getPresetManager?.('openai');
        saved=manager?.getCompletionPresetByName?.(name);
        if(!saved){
            const list=manager?.getPresetList?.();
            saved=list?.presets?.[list?.preset_names?.[name]];
        }
    }catch{/* Standalone viewers may only expose live settings. */}
    const settings=c.extensionSettings?.baiBaiToolkit;
    const gate=!!(settings||window.__baiBaiToolkitExtensionInstalled)&&settings?.presetGroupingEnabled!==false;
    return {...groupData(s,saved),gate};
}
function collect(s){
    const data=grouping(s);
    return catalog(s,100001,data,data.gate);
}
const fingerprint=s=>JSON.stringify([s?.preset_settings_openai,s?.prompts,s?.prompt_order,grouping(s)]);
function current(){
    const s=context().chatCompletionSettings;
    return {name:s?.preset_settings_openai,items:collect(s).filter(p=>p.body&&(all.checked||p.on))};
}
const position=p=>p.pos?'第 '+p.pos+' 位 · '+(p.on?'开启':'关闭'):'未排序';
const groupLabel=p=>p.group+(p.groupOff?'（组已关闭）':'');
const label=p=>groupLabel(p)+' · '+position(p);
function count(){
    $('[data-count]').textContent='已选 '+selected.size+' 条';
    $('[data-rename]').disabled=!selected.size;
}
function preview(lines,action,apply){
    const d=el('dialog',null,'preview'),box=el('div'),cancel=el('button','取消'),ok=el('button',action);
    d.append(el('strong',action),el('p','写入「'+current().name+'」，同时保存当前条目和排序。'),box,cancel,ok);
    for(const line of lines)box.append(el('p',line));
    panel.append(d);
    cancel.onclick=()=>d.close();
    d.onclose=()=>d.remove();
    ok.onclick=()=>{d.close();persist(apply)};
    d.showModal();cancel.focus();
}
async function persist(apply){
    if(saving)return;
    const c=context(),s=c.chatCompletionSettings,name=s?.preset_settings_openai;
    try{
        const manager=c.getPresetManager?.('openai');
        if(!name||manager?.getSelectedPresetName()!==name||fingerprint(s)!==stamp)throw Error('预设已变化或无法确认，请重新打开面板');
        const {presets,preset_names}=manager.getPresetList();
        const base=Object.hasOwn(preset_names,name)?presets[preset_names[name]]:null;
        if(!base||!Array.isArray(s.prompt_order))throw Error('无法读取原预设，已停止');
        const next=structuredClone({...base,prompts:s.prompts,prompt_order:s.prompt_order});
        const native=grouping(s).native;
        if(native&&Array.isArray(native.groups)){
            next.extensions??={};
            next.extensions.baibaiToolkit??={};
            next.extensions.baibaiToolkit.presetPromptGroups=structuredClone(native);
        }
        apply(next);
        saving=true;panel.querySelector('section').inert=true;
        msg.textContent='保存中…';
        await manager.savePreset(name,next,{skipUpdate:true});
        const unchanged=fingerprint(context().chatCompletionSettings)===stamp;
        Object.assign(base,structuredClone(next));
        if(!unchanged)throw Error('原预设已保存，当前页面有新变化，请重新加载预设');
        Object.assign(s,structuredClone({prompts:next.prompts,prompt_order:next.prompt_order}));
        if(native&&Array.isArray(native.groups)){
            s.extensions??={};
            s.extensions.baibaiToolkit??={};
            s.extensions.baibaiToolkit.presetPromptGroups=structuredClone(next.extensions.baibaiToolkit.presetPromptGroups);
        }
        c.saveSettingsDebounced?.();
        import('/scripts/openai.js').then(m=>m.promptManager?.renderDebounced()).catch(()=>{});
        run(true);msg.textContent='已保存 · '+msg.textContent;
    }catch(e){msg.textContent=e.message;alert(e.message)}
    finally{saving=false;$('section').inert=false}
}
function remove(p){
    const refs=items.filter(x=>x.key===p.key);
    const multi=refs.length>1;
    preview([label(p)+'\n'+p.name+'\n'+(multi?'只移除本位置，其他引用保留。':'删除正文及所有排序引用，无法撤销。')],multi?'移除此位置':'确认删除',next=>{
        if(multi)next.prompt_order.find(x=>String(x.character_id)==='100001').order.splice(p.pos-1,1);
        else{
            const members=next.extensions?.baibaiToolkit?.presetPromptGroups?.prompts;
            if(members)delete members[p.key];
            next.prompts=next.prompts.filter(x=>x.identifier!==p.key);
            for(const x of next.prompt_order)if(Array.isArray(x.order))x.order=x.order.filter(o=>o.identifier!==p.key);
        }
    });
}
$('[data-rename]').onclick=()=>{
    const changes=new Map(),lines=[];
    for(const p of items)if(selected.has(p.key)&&!changes.has(p.key)){
        const name=(pre.value&&!p.name.startsWith(pre.value)?pre.value:'')+p.name+(post.value&&!p.name.endsWith(post.value)?post.value:'');
        if(name!==p.name){changes.set(p.key,name);lines.push(label(p)+'\n'+p.name+' → '+name)}
    }
    if(!lines.length)return alert('请输入前缀或后缀，已有的部分会自动跳过。');
    preview(lines,'确认改名 '+lines.length+' 条',next=>{
        for(const p of next.prompts)if(changes.has(p.identifier))p.name=changes.get(p.identifier);
    });
};
function detail(p,i){
    const box=el('article');
    const heading=i?el('button',null,'pl-toggle'):box;
    heading.append(el('b',(i||'')+p.name),el('small',label(p)+' · '+p.role+' · '+p.where+' · '+p.trigger+' · '+p.body.length+' 字符'));
    if(i){
        heading.type='button';
        heading.setAttribute('aria-expanded','false');
        const hint=el('span','展开正文 ＋');
        heading.append(hint);
        box.append(heading);
        heading.onclick=()=>{
            const open=heading.getAttribute('aria-expanded')!=='true';
            heading.setAttribute('aria-expanded',String(open));
            hint.textContent=open?'收起正文 −':'展开正文 ＋';
            body.hidden=!open;
            if(open&&!body.textContent)body.textContent=p.body||'无静态正文';
        };
    }
    if(!p.locked){
        const del=el('button','删除条目','danger');
        del.onclick=()=>pending?alert("请先暂停复核，等待当前请求完成"):remove(p);box.append(del);
    }
    const body=el('div',i?'':p.body||'无静态正文','body');
    body.hidden=!!i;
    box.append(body);
    return box;
}
function render(){
    list.replaceChildren();
    const term=query.value.trim().toLowerCase();
    const match=p=>!term||[p.name,p.group,p.body].some(v=>v.toLowerCase().includes(term));
    const inGroup=p=>!group.value||p.groupKey===group.value;
    visible=items.filter(p=>inGroup(p)&&match(p));
    count();
    if(managing){
        msg.textContent='共 '+items.length+' 项 · 筛选出 '+visible.length+' 项';
        const sections=new Map(),buckets=new Map();
        for(const p of visible){
            if(!buckets.has(p.groupKey))buckets.set(p.groupKey,[]);
            buckets.get(p.groupKey).push(p);
        }
        for(const p of visible){
            let container=list;
            if(p.source==='柏宝箱'||p.source==='兼容分组'){
                if(!sections.has(p.groupKey)){
                    const fold=el('details',null,'pl-group'),heading=el('summary');
                    const members=buckets.get(p.groupKey);
                    heading.append(el('b',groupLabel(p)+' · '+members.length+' 项'),el('small',p.source+' · '+members.filter(x=>x.on).length+' 项开启'));
                    fold.open=!!(term||group.value||!p.collapsed);
                    fold.append(heading);list.append(fold);sections.set(p.groupKey,fold);
                }
                container=sections.get(p.groupKey);
            }
            const row=el('div',null,'row'),check=el('input'),card=el('details'),title=el('summary');
            check.dataset.entry=p.id;check.type='checkbox';check.disabled=p.locked;check.checked=selected.has(p.key);
            check.setAttribute('aria-label','选择 '+p.name);
            check.onchange=()=>{
                if(check.checked)selected.add(p.key);else selected.delete(p.key);
                list.querySelectorAll('input').forEach(x=>x.checked=selected.has(items[Number(x.dataset.entry)-1].key));count();
            };
            title.append(el('b',p.name),el('small',label(p)+(p.source?' · '+p.source:'')));
            card.append(title);card.ontoggle=()=>{if(card.open&&card.childElementCount===1)card.append(detail(p))};
            row.append(check,card);container.append(row);
        }
        return;
    }
    const found=rows.filter(r=>(!filter.value||filter.value===r.kind)&&(inGroup(r.a)&&inGroup(r.b))&&(match(r.a)||match(r.b)||r.reason.toLowerCase().includes(term)));
    list.append(el('small','显示 '+found.length+' 对'));
    let offset=0;
    const more=el('button','显示更多');
    function page(){
        more.remove();
        for(const r of found.slice(offset,offset+25)){
            const card=el('details'),title=el('summary');
            title.append(el('small',label(r.a)+' ↔ '+label(r.b)),el('small',r.kind),el('b','① '+r.a.name+'  /  ② '+r.b.name),el('span',r.reason.split('\n').slice(0,2).join(' · ')));
            card.append(title);
            card.ontoggle=()=>{
                if(!card.open||card.childElementCount>1)return;
                card.append(el('p',r.reason));
                const pair=el('div',null,'pair');
                [r.a,r.b].forEach((p,i)=>{
                    pair.append(detail(p,i?'② ':'① '));
                });
                card.append(pair);
            };
            list.append(card);
        }
        offset+=25;
        if(offset<found.length)list.append(more);
    }
    more.onclick=page;
    page();
}
function run(keep=false){
    revision++;selected.clear();entries=[];items=[];rows=[];filter.value='';
    const old=keep===true?group.value:'';
    if(keep!==true)query.value='';
    if(keep===true)pre.value=post.value='';
    group.replaceChildren(new Option('全部分组',''));
    tabs.forEach((t,i)=>t.setAttribute('aria-pressed',String(Boolean(i)===managing)));
    $('[data-check]').hidden=filter.hidden=managing;
    $('[data-edit]').hidden=!managing;
    try{
        const s=context().chatCompletionSettings;
        stamp=fingerprint(s);items=collect(s);
        const state=current();snapshot=JSON.stringify(state);entries=state.items;
        $('[data-name]').textContent=state.name||'当前聊天补全预设';
        const counts=new Map();
        for(const p of managing?items:entries){
            if(!counts.has(p.groupKey))counts.set(p.groupKey,{p,n:0});
            counts.get(p.groupKey).n++;
        }
        const numbered=new Map();
        for(const [key,{p,n}] of [...counts].sort((a,b)=>a[1].p.groupOrder-b[1].p.groupOrder)){
            const num=(numbered.get(p.group)||0)+1;
            numbered.set(p.group,num);
            group.add(new Option(groupLabel(p)+(num>1?' #'+num:'')+' ('+n+')',key));
        }
        if(counts.has(old))group.value=old;
        local=managing?[]:scan(entries,Number(level.value));rows=local;
        msg.textContent=entries.length+' 条正文 · '+rows.length+' 对候选 · 展开核对原文';
        if(managing||pending)render();
        prepare();
    }catch(e){list.replaceChildren();msg.textContent=e.message;ai.disabled=true;controls.hidden=true}
}
tabs.forEach((t,i)=>t.onclick=()=>{if(managing!==Boolean(i)){managing=Boolean(i);run()}});
$('[data-select]').onclick=()=>{for(const p of visible)if(!p.locked)selected.add(p.key);render()};
$('[data-clear]').onclick=()=>{selected.clear();render()};
const controls=el('div',null,'pl-review');
controls.innerHTML='<details><summary>复核设置与日志</summary>'+
'<div class="tools"><select data-api aria-label="接口"><option value="main">酒馆主 API</option><option value="custom">独立 API</option></select>'+
'<label>每批 <select data-size><option>5</option><option>10</option><option>3</option><option>1</option></select> 对</label>'+
'<label>重试 <select data-retries><option>2</option><option>1</option><option>0</option><option>3</option></select> 次</label></div>'+
'<div data-custom hidden><input type="url" placeholder="接口地址 https://…/v1" autocomplete="off"><input placeholder="模型名称" data-model><input type="password" autocomplete="off" placeholder="API Key（不保存）"><small>OpenAI 兼容接口，浏览器直连，需要允许跨域。修改地址会清空密钥。</small></div>'+
'<small>按本地候选复核。选组仅发送组内配对，搜索和结果类型不限制发送。进度与理由保存在本机。</small>'+
'<div class="tools"><button data-reset>清除本任务记录</button></div><div class="pl-log"></div></details>'+
'<progress hidden></progress><div class="tools"><small data-progress></small><button data-pause hidden>暂停</button></div>';
$('[data-edit]').before(controls);
const api=$('[data-api]'),size=$('[data-size]'),retry=$('[data-retries]'),address=$('[type=url]'),model=$('[data-model]'),secret=$('[type=password]');
const bar=$('progress'),status=$('[data-progress]'),pause=$('[data-pause]'),logs=$('.pl-log');
let job=null,paused=false,local=[],memory=new Map(),storageWarning='';
function config(){
    if(api.value==='main')return {url:'',model:context().chatCompletionSettings?.chat_completion_source||'main'};
    const url=new URL(address.value.trim());
    if(url.username||url.password||url.search||url.hash||!(url.protocol==='https:'||(url.protocol==='http:'&&['localhost','127.0.0.1','[::1]'].includes(url.hostname))))throw Error('请使用不含密钥或参数的 HTTPS 接口地址');
    url.pathname=url.pathname.replace(/\/+$/,'');
    if(!url.pathname.endsWith('/chat/completions'))url.pathname=url.pathname.replace(/\/$/,'')+'/chat/completions';
    if(!model.value.trim())throw Error('请填写模型名称');
    return {url:url.href,model:model.value.trim(),key:secret.value.trim()};
}
function log(j,text){
    const safe=String(text).replace(/Bearer\s+\S+|sk-[\w-]+/gi,'[隐藏]').slice(0,220);
    j.logs.unshift(new Date().toLocaleTimeString()+' '+safe);
    j.logs.length=Math.min(60,j.logs.length);
}
function save(j){
    const data=JSON.stringify({done:j.done,results:j.results,logs:j.logs});
    memory.set(j.key,data);
    try{localStorage.setItem(j.key,data);storageWarning=''}
    catch{storageWarning=' · 存储不可用，仅本页保留'}
}
function display(j,update=false){
    if(job!==j)return;
    const done=j.done.length,total=j.batches.length;
    bar.hidden=!total;bar.max=total||1;bar.value=done;
    status.textContent=(j.note||'')+' '+done+'/'+total+' 批 · '+j.count+' 对候选 · AI 命中 '+j.results.length+' 对'+storageWarning;
    ai.textContent=done===total&&total?'复核完成':done?'继续复核':'AI 语义复核';
    ai.disabled=pending||done===total;
    logs.textContent=j.logs.join('\n')||'暂无日志';
    if(update){
        const byId=new Map(entries.map(p=>[p.id,p]));
        rows=[...j.results.map(r=>({kind:'AI 复核',a:byId.get(r.a),b:byId.get(r.b),reason:r.reason})).filter(r=>r.a&&r.b),...local];
        render();
    }
}
function prepare(){
    controls.hidden=managing;
    if(managing||pending)return;
    $('[data-custom]').hidden=api.value!=='custom';
    const candidates=local.filter(({a,b})=>!group.value||(a.groupKey===group.value&&b.groupKey===group.value));
    const batches=plan(candidates,Number(size.value));
    const key='plens:v13:'+signature(snapshot+JSON.stringify([level.value,group.value,size.value,api.value,api.value==='main'?context().chatCompletionSettings?.chat_completion_source:[address.value.trim(),model.value.trim()]]));
    let state;
    try{state=JSON.parse(memory.get(key)||localStorage.getItem(key)||'null')}catch{}
    job={key,batches,count:candidates.length,done:state?.done||[],results:state?.results||[],logs:state?.logs||[],note:state?'已恢复':'待复核'};
    if(!candidates.length)job.note='无可复核的组内配对';
    display(job,true);
}
function busy(value){
    pending=value;
    for(const node of [...tabs,group,all,level,$('[data-run]'),...controls.querySelectorAll('input,select,[data-reset]')])node.disabled=value;
    pause.hidden=!value;pause.disabled=false;
}
function suspend(){
    paused=true;pause.disabled=true;
    if(job){job.note='本次请求结束后暂停';display(job)}
}
pause.onclick=suspend;
$('[data-reset]').onclick=()=>{
    if(pending||!job||!confirm('清除本任务的进度、AI 结果和日志？'))return;
    memory.delete(job.key);
    try{localStorage.removeItem(job.key)}catch{}
    filter.value='';prepare();
};
for(const node of [api,size,address,model])node.onchange=prepare;
address.oninput=()=>{secret.value=''};
group.onchange=()=>{if(managing)render();else prepare()};
panel.oncancel=e=>{if(saving)e.preventDefault()};
ai.onclick=async()=>{
    if(pending)return;
    const rev=revision;
    let j;
    try{
        if(JSON.stringify(current())!==snapshot){run();msg.textContent+='。预设已变化，请重新确认。';return}
        const cfg=config();
        prepare();j=job;
        const remaining=j.batches.map((_,i)=>i).filter(i=>!j.done.includes(i));
        if(!remaining.length)return;
        const retries=Number(retry.value);
        let chars=0,clips=0;
        for(const i of remaining){
            const {prompt,clipped}=encode(j.batches[i]);
            chars+=prompt.length;if(clipped)clips++;
        }
        const target=cfg.url?cfg.url+' · '+cfg.model:'酒馆主 API · '+cfg.model;
        if(!confirm('复核范围 '+group.selectedOptions[0].textContent+'，共 '+j.count+' 对本地候选。\n将向 '+target+' 发送剩余 '+remaining.length+' 批条目名称、正文及位置等（约 '+chars+' 字符，'+clips+' 批使用节选）。每批最多重试 '+retries+' 次，可能计费。结果和日志保存到本机。确认发送？'))return;
        busy(true);paused=false;
        const same=()=>JSON.stringify(current())===snapshot&&(cfg.url||config().model===cfg.model)&&(!cfg.url?context().mainApi==='openai':true);
        const check=()=>{if(!same())throw Error('预设或接口已变化，请检查聊天补全设置并重新扫描')};
        log(j,'开始 · '+remaining.length+' 批 · '+chars+' 字符 · 节选 '+clips+' 批');
        for(const i of remaining){
            if(paused||rev!==revision)break;
            let result;
            for(let attempt=0;attempt<=retries;attempt++){
                if(paused||rev!==revision)break;
                check();
                j.note='第 '+(i+1)+' 批'+(attempt?' · 重试 '+attempt:' 处理中');
                display(j);
                try{
                    result=await ask(context(),cfg,j.batches[i]);
                    break;
                }catch(e){
                    let reason=String(e.message||e);
                    if(cfg.key)reason=reason.split(cfg.key).join('[隐藏]');
                    if(reason.includes('No message generated'))reason+=' · 酒馆未提取到正文，请缩小批次或查看服务端日志';
                    if(reason.includes('Failed to fetch'))reason+=' · 检查网络、接口地址与跨域设置';
                    log(j,j.note+' · '+reason);save(j);display(j);
                    if(paused||rev!==revision)break;
                    if(e.stop||attempt===retries)throw Error('第 '+(i+1)+' 批失败 · '+j.logs[0].slice(0,160));
                    await new Promise(resolve=>setTimeout(resolve,1500*2**attempt));
                }
            }
            if(!result)break;
            check();
            j.done.push(i);j.results.push(...result);
            log(j,'第 '+(i+1)+' 批已完成 · 命中 '+result.length+' 对');save(j);
            if(rev===revision)display(j,true);
        }
        j.note=j.done.length===j.batches.length?'复核完成':'已暂停';
        if(rev===revision&&j.results.length){filter.value='AI 复核';query.value=''}
    }catch(e){
        if(j){j.note='已暂停';log(j,e.message);save(j)}
        if(rev===revision){msg.textContent='复核暂停 · '+e.message;controls.querySelector('details').open=true}
    }finally{
        busy(false);
        if(rev===revision&&j){display(j,true);if(j.note==='复核完成')msg.textContent='已完成本轮复核，本地结果仍可筛选。'}
        else if(panel.open)prepare();
    }
};
all.onchange=level.onchange=$('[data-run]').onclick=run;
filter.onchange=query.oninput=render;
$('[data-close]').onclick=()=>{if(!saving)panel.close()};
panel.onclose=()=>{if(pending)suspend();job=null;local=[];revision++;rows=[];entries=[];items=[];stamp=pre.value=post.value="";snapshot='';list.replaceChildren()};
function mount(){
    document.body.append(panel);
    for(const id of ['extensionsMenu','extensions_settings2','extensions_settings']){
        const target=document.getElementById(id);
        if(!target)continue;
        const button=el('div',null,id==='extensionsMenu'?'list-group-item flex-container flexGap5':'menu_button menu_button_icon');
        button.style.width='fit-content';
        button.append(el('i',null,'fa-solid fa-magnifying-glass'),el('span','预设透镜 · 条目查重'));
        button.onclick=()=>{panel.showModal();
            const rgb=getComputedStyle(panel).color.match(/\d+/g)?.map(Number);
            const light=rgb&&rgb[0]*.3+rgb[1]*.59+rgb[2]*.11>145;
            panel.style.setProperty('--paper',light?'#181a20':'#fafafa');
            panel.style.colorScheme=light?'dark':'light';
            managing=false;run();$('section').scrollTop=0};
        target.append(button);
        if(id!=='extensionsMenu')break;
    }
}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',mount,{once:true});
else mount();
