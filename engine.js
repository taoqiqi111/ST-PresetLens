// BaiBai stores group membership by prompt identifier, independent of display names.
export function groupData(settings,saved){
    const live=settings?.extensions, disk=saved?.extensions;
    return {
        native:live?.baibaiToolkit?.presetPromptGroups??disk?.baibaiToolkit?.presetPromptGroups,
        legacy:live?.entryGrouping??disk?.entryGrouping
    };
}
function resolveGroups(data,order){
    const ids=order.map(o=>o.identifier),groups=new Map(),members=new Map();
    const native=data.native;
    if(Array.isArray(native?.groups)){
        for(const [i,g] of native.groups.entries()){
            if(!g?.id||groups.has(String(g.id)))continue;
            groups.set(String(g.id),{...g,order:Number.isFinite(+g.order)?+g.order:i});
        }
        for(const id of ids){
            const g=groups.get(String(native.prompts?.[id]?.groupId));
            if(g)members.set(id,g);
        }
        if(groups.size)return {members,source:'柏宝箱'};
    }
    const legacy=data.legacy;
    const list=[legacy,legacy?.groups,legacy?.entries,legacy?.entryGroups,legacy?.items].find(Array.isArray);
    if(!list)return null;
    const ranges=new Map(),explicit=new Map();
    list.forEach((g,i)=>{
        if(!g)return;
        const group={id:g.id||'legacy-'+i,name:g.name,order:i,collapsed:true};
        const a=ids.indexOf(g.startIdentifier),b=ids.indexOf(g.endIdentifier);
        const offset=String(g.mode).toLowerCase()==='exclusive'?1:0;
        if(a>=0&&b>=0)for(const id of ids.slice(Math.min(a,b)+offset,Math.max(a,b)+1-offset)){
            if(!ranges.has(id))ranges.set(id,group);
        }
        if(Array.isArray(g.memberIdentifiers))for(const id of g.memberIdentifiers){
            if(ids.includes(id)&&!explicit.has(id))explicit.set(id,group);
        }
    });
    if(ranges.size&&explicit.size)return null; // wait for BaiBai's import choice
    if(!ranges.size&&!explicit.size)return null;
    return {members:ranges.size?ranges:explicit,source:'兼容分组'};
}
export function catalog(s,id=100001,data=groupData(s),gate=true){
    if(!Array.isArray(s?.prompts))throw Error('请先加载聊天补全预设');
    const order=s.prompt_order?.find(o=>String(o.character_id)===String(id))?.order??[];
    const byKey=new Map(),duplicates=new Set(),out=[],seen=new Set();
    for(const p of s.prompts){
        if(byKey.has(p.identifier))duplicates.add(p.identifier);
        byKey.set(p.identifier,p);
    }
    const bb=resolveGroups(data,order);
    let section='';
    function add(p,o,i){
        const key=p.identifier,name=String(p.name||key||'未命名');
        const body=p.marker?'':String(p.content??'').trim();
        const title=name.trim().match(/^(?:[-—━═─=＊*]{2,}|📁|📂|分组[：:])\s*(.*?)\s*[-—━═─=＊*]*$/u);
        if(!o)section='';
        if(o&&!p.marker&&!body&&title)section=/^(结束|end)$/i.test(title[1])?'':title[1];
        const raw=[o?.group_name,o?.groupName,o?.group,p.group_name,p.groupName,p.group,p.category,p.extensions?.group].map(x=>x?.name??x).find(x=>typeof x==='string'&&x.trim());
        const prefix=name.match(/(?:【([^】]+)】|\[([^\]]+)\]|「([^」]+)」|^([^|｜]{1,24})[|｜])/u)?.slice(1).find(Boolean)?.trim();
        const member=o&&bb?.members.get(key);
        const group=bb?(member?String(member.name||'未命名分组'):'未分组'):raw?.trim()||prefix||section||'未分组';
        const groupKey=bb?(member?'bb:'+member.id:'bb:none:unassigned'):group;
        const groupOff=member?.enabled===false;
        const source=bb?bb.source:raw?'条目字段':prefix?'名称推断':section?'分隔标题':'';
        const locked=!!(p.marker||p.system_prompt||!key||duplicates.has(key)||['main','nsfw','jailbreak','enhanceDefinitions','dialogueExamples','chatHistory','worldInfoBefore','worldInfoAfter','charDescription','charPersonality','scenario','personaDescription'].includes(key));
        out.push({id:out.length+1,key,name,body,group,groupKey,groupOff,groupOrder:member?.order??Infinity,collapsed:!!member?.collapsed,source,locked,pos:o?i+1:null,on:!!o?.enabled&&!(gate&&groupOff),role:p.role||'system',
            where:p.injection_position===1?'深度 '+p.injection_depth:'相对位置',trigger:p.injection_trigger?.join('、')||'常规'});
    }
    order.forEach((o,i)=>{const p=byKey.get(o.identifier);if(p){seen.add(o.identifier);add(p,o,i)}});
    for(const p of s.prompts)if(!seen.has(p.identifier))add(p);
    return out;
}
export function read(s,id=100001,all=false){
    return catalog(s,id).filter(p=>p.body&&(all||p.on));
}
const rules=[
 ['禁止代演用户',/(?:禁止|不得|不许|不能|不要|不可|严禁|避免|切勿|绝不|勿).{0,12}(?:代替|替|代演|扮演|控制|操控|代写|决定|描写|生成|编写|模拟).{0,10}(?:用户|玩家|user|主控)|禁止抢话|不抢话|never (?:speak|act) for .{0,3}user/i],
 ['限制全知视角',/禁止上帝视角|非全知|信息隔离|认知边界|视角受限|有限视角|不得读心|禁止读心|仅知晓/],
 ['保持人设',/不(?:得|要|能)?崩人设|避免ooc|禁止ooc|保持角色一致|遵循人设|符合.{0,6}(?:人设|性格)|stay in character/i],
 ['推进剧情',/推进.{0,5}(剧情|故事|情节)|(剧情|故事|情节).{0,5}(发展|推进)|推动情节/],
 ['避免重复',/(避免|严禁|禁止|不要|不得|不可|防止).{0,8}(重复|复述|雷同|复读|照搬)/],
 ['篇幅控制',/字数|篇幅|[零一二三四五六七八九十百千万\d]+\s*字|word count/i],
 ['第一人称',/第一人称|first person/i],['第二人称',/第二人称|second person/i],['第三人称',/第三人称|third person/i],
 ['心理描写',/内心独白|心理活动|心理描写|内心活动|心声/],
 ['感官描写',/五感|感官细节|感官描写|多感官/],
 ['对话格式',/对话.{0,10}(引号|括号|包裹)|引号.{0,8}(对白|对话|台词)/],
 ['状态栏',/状态栏|状态面板|角色面板|status bar/i],
 ['剧情摘要',/剧情总结|剧情摘要|前情提要|总结剧情|大总结|剧情回顾/],
 ['时间管理',/时间线|时间流逝|时间推进|更新时间|时间同步/],
 ['结尾选项',/行动选项|后续选项|分支选项|提供.{0,6}(选项|选择)|可选行动/],
 ['语言要求',/中文(回复|输出|回答)|使用简体中文|用中文|in chinese/i],
 ['段落排版',/分段|段落长度|段落之间|每段.{0,4}(行|句|字)/],
 ['慢节奏',/慢热|循序渐进|缓慢推进|放慢节奏/],
 ['小剧场',/小剧场|番外剧场/]
];
function features(p){
    const tags=new Map();
    for(const line of p.body.split(/[。！？；\n]/)){
        for(const [tag,re] of rules){
            const i=line.search(re);
            if(i>=0&&!tags.has(tag)) tags.set(tag,line.slice(Math.max(0,i-20),i+45).trim());
        }
    }
    const str=p.body.normalize('NFKC').toLowerCase().replace(/\s+/g,' ');
    const grams=new Set();
    for(let i=0;i<str.length-2;i++)grams.add(str.slice(i,i+3));
    return {p,tags,grams};
}
export function scan(entries,threshold=.68){
    const data=entries.map(features), results=[];
    for(let i=0;i<data.length;i++)for(let j=i+1;j<data.length;j++){
        const a=data[i],b=data[j];
        const same=a.p.body===b.p.body;
        const common=[...a.tags.keys()].filter(t=>b.tags.has(t));
        const [small,big]=a.grams.size<b.grams.size?[a.grams,b.grams]:[b.grams,a.grams];
        let hits=0;
        if(!same&&small.size>=6)for(const g of small)if(big.has(g))hits++;
        const score=2*hits/(small.size+big.size||1);
        const partial=small.size>=20&&hits/small.size>=.87;
        const kind=same?'正文相同':score>=threshold?'文本相似':partial?'局部重合':common.length?'功能相近':'';
        if(!kind)continue;
        const evidence=common.map(t=>t+'\n① '+a.tags.get(t)+'\n② '+b.tags.get(t)).join('\n');
        results.push({a:a.p,b:b.p,kind,rank:same?4:score>=threshold?2+score:partial?1.9:1+common.length/100,
            reason:(same?'去除首尾空白后正文一致':partial&&score<threshold?'较短条目的连续三字符片段有 '+Math.round(hits/small.size*100)+'% 也出现在另一条中':'文本相似度 '+Math.round(score*100)+'%')+(evidence?'\n'+evidence:'')});
    }
    return results.sort((a,b)=>b.rank-a.rank);
}
export function review(raw,entries){
    const arr=JSON.parse(raw.slice(raw.indexOf('['),raw.lastIndexOf(']')+1));
    if(!Array.isArray(arr))throw Error('结果格式异常');
    const seen=new Set(),out=[];
    for(const r of arr){
        const a=entries.find(p=>p.id===r?.a),b=entries.find(p=>p.id===r?.b);
        if(!a||!b||a===b||typeof r.reason!=='string')throw Error('AI 返回了无效编号或理由');
        const key=[a.id,b.id].sort().join('/');
        if(!seen.has(key))out.push({a,b,kind:'AI 复核',reason:r.reason});
        seen.add(key);
    }
    return out;
}
