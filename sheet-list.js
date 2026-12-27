import {icon} from './ui.js';
import {searchText} from './workflow.js';

const el=(doc,tag,cls,text)=>{const node=doc.createElement(tag);if(cls)node.className=cls;if(text!==undefined)node.textContent=text;return node;};
export const ROW_TYPE='application/x-gws-row';
// A name up to NAME_WIDTH stays on one line; a longer one wraps and is never cut.
const NAME_WIDTH=150,NARROW_NAME=100,CELL_WIDTH=150,GAP=4;

/** Columns that fit beside a readable name. The least important ones leave first. */
export function fittingColumns(columns,width,fixed=0,name=NAME_WIDTH){
  const kept=[...columns];
  const needed=()=>fixed+Math.min(name,width<400?NARROW_NAME:NAME_WIDTH)+kept.reduce((sum,column)=>sum+column.width+GAP,0);
  while(kept.length&&needed()>width){const last=kept.reduce((worst,column)=>column.priority<worst.priority?column:worst);kept.splice(kept.indexOf(last),1);}
  return kept.map(column=>column.id);
}

/** One list for every tab: 30px rows that use, move and carry the same menu. */
export function createLists({doc,t,signal,root,locale,prefs}) {
  const state=new Map();let floating=null,tooltip=null,drag=null;
  const of=tab=>{if(!state.has(tab))state.set(tab,{query:'',filter:'all'});return state.get(tab);};
  const collator=()=>new Intl.Collator(locale(),{sensitivity:'base',numeric:true});

  // ---- floating menu and value sources
  function place(node,anchor){
    root.append(node);const box=root.getBoundingClientRect(),size=node.getBoundingClientRect(),margin=8;
    const left=Math.min(anchor.left,box.right-size.width-margin),below=anchor.bottom+4+size.height<=box.bottom-margin;
    node.style.left=`${Math.max(margin,left-box.left)}px`;
    node.style.top=`${Math.max(margin,below?anchor.bottom+4-box.top:anchor.top-4-size.height-box.top)}px`;
  }
  function closeMenu(focus=true){if(!floating)return;const {node,opener,abort}=floating;floating=null;abort.abort();node.remove();if(focus&&opener?.isConnected)opener.focus({preventScroll:true});}
  function menu(items,opener,point){
    closeMenu(false);hideTip();const node=el(doc,'div','gws-menu');node.setAttribute('role','menu');node.setAttribute('aria-label',t('common.actions'));
    for(const item of items.filter(Boolean)){
      const button=el(doc,'button','',item.label);button.type='button';button.setAttribute('role','menuitem');button.disabled=!!item.disabled;button.tabIndex=-1;if(item.id)button.dataset.gwsMenu=item.id;
      button.onclick=event=>{closeMenu();void item.run(event);};node.append(button);
    }
    if(!node.childElementCount)return;
    const abort=new AbortController(),buttons=()=>[...node.querySelectorAll('button:not(:disabled)')];floating={node,opener,abort};
    place(node,point?{left:point.x,right:point.x,top:point.y,bottom:point.y}:opener.getBoundingClientRect());
    node.addEventListener('keydown',event=>{
      const list=buttons(),index=list.indexOf(doc.activeElement),target={ArrowDown:list[(index+1)%list.length],ArrowUp:list[(index-1+list.length)%list.length],Home:list[0],End:list.at(-1)}[event.key];
      if(target){event.preventDefault();event.stopPropagation();target.focus();}
      else if(event.key==='Escape'||event.key==='Tab'){event.preventDefault();event.stopPropagation();closeMenu();}
    });
    doc.addEventListener('pointerdown',event=>{if(!node.contains(event.target))closeMenu(false);},{capture:true,signal:abort.signal});
    // The scroll that brought the row into view may still be reported after the click that opened the menu.
    doc.defaultView.requestAnimationFrame(()=>doc.defaultView.requestAnimationFrame(()=>{if(!abort.signal.aborted)root.addEventListener('scroll',()=>closeMenu(false),{capture:true,signal:abort.signal});}));
    buttons()[0]?.focus({preventScroll:true});
  }
  function hideTip(){tooltip?.node.remove();tooltip?.owner.removeAttribute('aria-describedby');tooltip=null;}
  /** Show where a number comes from on hover and on keyboard focus. */
  function sources(node,rows){
    const show=()=>{
      hideTip();const list=rows();if(!list.length)return;
      const tip=el(doc,'dl','gws-tip');tip.setAttribute('role','tooltip');tip.id=`gws-tip-${crypto.randomUUID()}`;
      for(const row of list){const line=el(doc,'div');line.append(el(doc,'dt','',row.name||(row.key?t(row.key):t('item.type.effect'))),el(doc,'dd','',row.text??(row.first?String(row.value):`${row.value<0?'−':'+'}${Math.abs(row.value)}`)));tip.append(line);}
      tooltip={node:tip,owner:node};node.setAttribute('aria-describedby',tip.id);place(tip,node.getBoundingClientRect());
    };
    node.addEventListener('pointerenter',event=>{if(event.pointerType!=='touch')show();});node.addEventListener('pointerleave',hideTip);
    node.addEventListener('focus',()=>{if(node.matches(':focus-visible'))show();});node.addEventListener('blur',hideTip);
    node.addEventListener('keydown',event=>{if(event.key==='Escape'&&tooltip?.owner===node){event.stopPropagation();hideTip();}});
    return node;
  }

  // ---- dragging, shared with the favorites
  function draggable(node,source){
    node.draggable=true;
    node.addEventListener('dragstart',event=>{if(event.target!==node)return;event.stopPropagation();drag={...source,node};event.dataTransfer.effectAllowed='copyMove';event.dataTransfer.setData(ROW_TYPE,source.key||source.id);node.classList.add('gws-dragging');hideTip();closeMenu(false);});
    node.addEventListener('dragend',()=>{drag=null;root.querySelectorAll('.gws-dragging,.gws-drop-before').forEach(item=>item.classList.remove('gws-dragging','gws-drop-before'));});
  }
  function droppable(node,accepts,drop){
    const over=event=>drag&&event.dataTransfer?.types.includes(ROW_TYPE)&&accepts(drag);
    node.addEventListener('dragover',event=>{if(!over(event))return;event.preventDefault();event.stopPropagation();node.classList.add('gws-drop-before');});
    node.addEventListener('dragleave',event=>{if(!node.contains(event.relatedTarget))node.classList.remove('gws-drop-before');});
    node.addEventListener('drop',event=>{node.classList.remove('gws-drop-before');if(!over(event))return;event.preventDefault();event.stopPropagation();const source=drag;drag=null;drop(source);});
  }

  // ---- list
  const fixed=view=>view.dataset.edit==='true'?(view.dataset.grip==='true'?18+GAP:0)+66:22;
  /** The widest name and the widest value of each column, read once per drawn list. */
  function measure(view){
    if(view.gwsSizes)return view.gwsSizes;
    const wide=nodes=>Math.ceil(Math.max(0,...[...nodes].map(node=>node.getBoundingClientRect().width)));
    view.dataset.hidden='';view.classList.add('gws-measuring');
    const sizes={name:wide(view.querySelectorAll('.gws-group:not([data-lead]) :is(.gws-line-name,h3)')),columns:(view.gwsColumns||[]).map(column=>{const full=Math.max(column.width,wide(view.querySelectorAll(`.gws-cell-${column.id}`))+GAP);return {...column,full,width:Math.min(CELL_WIDTH,full)};})};
    view.classList.remove('gws-measuring');if(sizes.name)view.gwsSizes=sizes;return sizes;
  }
  function fit(){
    for(const view of root.querySelectorAll('[data-gws-list]')){
      const {name,columns:measured}=measure(view),edit=view.dataset.edit==='true',base=view.gwsColumns||[],take=list=>fittingColumns(list,view.clientWidth,fixed(view)+GAP,name);
      // Where one line per value does not fit, a value takes a second line before its column leaves.
      const tight=view.clientWidth>=400&&take(measured).length<measured.length,columns=tight?measured.map((column,index)=>({...column,width:base[index].width})):measured,shown=take(columns);
      const kept=columns.filter(column=>shown.includes(column.id));let spare=view.clientWidth-fixed(view)-GAP-name-kept.reduce((sum,column)=>sum+column.width+GAP,0);
      const tracks=[...(view.dataset.grip==='true'?['18px']:[]),'minmax(0,1fr)',...kept.map(column=>{const more=Math.max(0,Math.min(spare,column.full-column.width));spare-=more;return `${column.width+more}px`;}),edit?'66px':'22px'];
      for(const group of view.querySelectorAll('.gws-group[data-lead]'))group.style.setProperty('--gws-name-span',1+group.dataset.lead.split(' ').filter(id=>shown.includes(id)).length);
      view.style.setProperty('--gws-columns',tracks.join(' '));
      view.dataset.hidden=columns.filter(column=>!shown.includes(column.id)).map(column=>column.id).join(' ');
    }
  }
  function toolbar(tab,{filters,placeholder,redraw}){
    const bar=el(doc,'div','gws-list-tools'),current=of(tab),search=el(doc,'input');
    search.type='search';search.placeholder=placeholder;search.setAttribute('aria-label',placeholder);search.value=current.query;search.dataset.gwsKey=`search-${tab}`;
    search.oninput=()=>{current.query=search.value;redraw();};
    search.onkeydown=event=>{if(event.key==='Escape'&&search.value){event.preventDefault();event.stopPropagation();search.value='';current.query='';redraw();}else if(event.key==='Enter')event.preventDefault();};
    const choose=(key,label,options,value,change)=>{
      const select=el(doc,'select');select.setAttribute('aria-label',label);select.dataset.gwsKey=`${key}-${tab}`;
      for(const [id,text] of options){const option=el(doc,'option','',text);option.value=id;select.append(option);}
      select.value=value;select.onchange=()=>{change(select.value);redraw();};bar.append(select);
    };
    bar.append(search);
    if(filters.length)choose('filter',t('common.type'),[['all',t('sheet.filterAll')],...filters],filters.some(([id])=>id===current.filter)?current.filter:current.filter='all',value=>{current.filter=value;});
    choose('sort',t('sheet.sort'),[['name',t('sheet.sortName')],['manual',t('sheet.sortManual')]],prefs.get().sort?.[tab]||'name',value=>prefs.set('sort',tab,value));
    return bar;
  }
  const manual=tab=>(prefs.get().sort?.[tab]||'name')==='manual';
  function visible(tab,rows,ordered=false){
    const current=of(tab),query=searchText(current.query.trim());
    const kept=rows.filter(row=>(current.filter==='all'||row.tags?.has(current.filter))&&(!query||searchText([row.name,row.sub,row.search].join(' ')).includes(query)));
    return ordered||manual(tab)?kept:kept.sort((a,b)=>collator().compare(a.name,b.name));
  }
  function cell(column,value){
    const box=el(doc,'span',`gws-cell gws-cell-${column.id}`);if(value===null||value===undefined||value==='')return box;
    if(value.nodeType)box.append(value);else box.textContent=String(value);
    return box;
  }
  function line(tab,row,columns,{edit,grip,move,section}){
    const article=el(doc,'article','gws-line'),grid=el(doc,'div','gws-grid'),key=`${tab}:${row.id}`,reorder=section.move||move,sortable=!!reorder&&(section.ordered||manual(tab));
    if(row.entryId)article.dataset.entryId=row.entryId;Object.assign(article.dataset,row.data||{});article.dataset.gwsRow=row.id;if(row.off)article.classList.add('gws-off');
    if(grip)grid.append(el(doc,'span','gws-grip',sortable?'⠿':''));
    const name=el(doc,'button','gws-line-name');name.type='button';name.dataset.gwsKey=`row-${key}`;Object.assign(name.dataset,row.useData||{});if(row.blocked)name.title=row.blocked;
    name.append(el(doc,'span','',row.name));for(const mark of row.marks||[]){const tag=el(doc,'abbr','gws-mark',mark.text);tag.title=mark.title;name.append(tag);}
    if(row.sub)name.append(' ',el(doc,'small','',row.sub));
    const dots=el(doc,'button','gws-dots');dots.type='button';dots.tabIndex=-1;dots.append(icon(doc,'dots'));dots.setAttribute('aria-haspopup','menu');dots.setAttribute('aria-label',t('sheet.menu',{name:row.name}));
    /** Values whose column does not fit this window. */
    const rest=()=>{const hidden=el(doc,'dl','gws-line-rest');for(const column of columns){const content=row.cells?.[column.id];if(content===null||content===undefined||content==='')continue;const item=el(doc,'div',`gws-hidden-${column.id}`),copy=content.nodeType?row.plain?.[column.id]:content;if(!copy)continue;item.append(el(doc,'dt','',section.labels?.[column.id]||column.label),el(doc,'dd','',copy));hidden.append(item);}return hidden.childElementCount?hidden:null;};
    const press=edit?row.open:row.use||row.read;name.disabled=!press;name.onclick=event=>{void press?.(event);};
    const items=()=>[...(row.menu?.()||[]),sortable&&{id:'up',label:t('sheet.moveUp'),run:()=>shift(-1),disabled:section.rows.indexOf(row)<=0},sortable&&{id:'down',label:t('sheet.moveDown'),run:()=>shift(1),disabled:section.rows.indexOf(row)>=section.rows.length-1}];
    const shift=step=>{const index=section.rows.indexOf(row),target=index+step;if(target<0||target>=section.rows.length)return;reorder(row.id,step<0?section.rows[target].id:section.rows[target+1]?.id??null,section.rows.map(item=>item.id));};
    dots.onclick=()=>menu(items(),dots);
    grid.oncontextmenu=event=>{event.preventDefault();event.stopPropagation();menu(items(),name,event.clientX||event.clientY?{x:event.clientX,y:event.clientY}:undefined);};
    grid.append(name,...columns.map(column=>cell(column,row.cells?.[column.id])));
    if(edit){const tools=el(doc,'span','gws-line-tools');tools.append(...(row.tools?.()||[]),dots);grid.append(tools);}else grid.append(dots);
    article.append(grid);const hidden=rest();if(hidden)article.append(hidden);
    article.addEventListener('keydown',event=>{
      if(event.target.matches('input,select,textarea'))return;
      const move=step=>{const names=[...root.querySelectorAll('.gws-line-name')],next=names[names.indexOf(name)+step];next?.focus();next?.scrollIntoView({block:'nearest'});};
      const along=step=>{const list=[...grid.querySelectorAll('button:not(:disabled)')],next=list[list.indexOf(doc.activeElement)+step];next?.focus();};
      if(event.altKey&&['ArrowUp','ArrowDown'].includes(event.key)&&sortable){event.preventDefault();shift(event.key==='ArrowUp'?-1:1);}
      else if(event.key==='ArrowDown'){event.preventDefault();move(1);}else if(event.key==='ArrowUp'){event.preventDefault();move(-1);}
      else if(event.key==='ArrowRight'){event.preventDefault();along(1);}else if(event.key==='ArrowLeft'){event.preventDefault();along(-1);}
    });
    if(sortable||row.favorite)draggable(article,{kind:'row',id:row.id,key:row.favorite||'',section:section.id,tab});
    // A row dragged down lands after its target, one dragged up lands before it.
    if(sortable)droppable(article,source=>source.kind==='row'&&source.tab===tab&&source.section===section.id&&source.id!==row.id,source=>{
      const ids=section.rows.map(item=>item.id),target=ids.indexOf(row.id);reorder(source.id,ids.indexOf(source.id)<target?ids[target+1]??null:row.id,ids);
    });
    return article;
  }
  /** Sections with their rows. Outside edit mode an empty section is absent. */
  function list(tab,{sections,columns,edit=false,move}){
    const view=el(doc,'div','gws-list-view'),used=columns.filter(column=>column.always&&edit||sections.some(section=>section.rows.some(row=>{const value=row.cells?.[column.id];return value!==undefined&&value!==null&&value!=='';})));
    const grip=edit&&sections.some(section=>(section.move||move)&&(section.ordered||manual(tab))&&section.rows.length>1);
    view.dataset.gwsList=tab;view.dataset.grip=String(grip);view.dataset.edit=String(edit);view.gwsColumns=used;let shown=0;
    for(const source of sections){
      const section={...source,rows:visible(tab,source.rows,source.ordered)};if(!section.rows.length&&!section.body&&!(source.keep&&!of(tab).query&&of(tab).filter==='all'))continue;
      shown++;const box=el(doc,'section','gws-group');box.dataset.gwsGroup=section.id;const head=el(doc,'header','gws-grid');
      const title=el(doc,'h3','',section.title);if(section.extra)title.append(section.extra);
      const body=el(doc,'div','gws-lines'),filled=column=>section.rows.some(row=>{const value=row.cells?.[column.id];return value!==undefined&&value!==null&&value!=='';}),first=used.findIndex(filled);
      // Columns this section leaves empty next to the name give it their room.
      const lead=used.slice(0,first<0?used.length:first),own=used.slice(lead.length);if(lead.length)box.dataset.lead=lead.map(column=>column.id).join(' ');
      body.append(...[section.facts,section.body].filter(Boolean),...section.rows.map(row=>line(tab,row,own,{edit,grip,move,section})));
      if(grip)head.append(el(doc,'span'));
      head.append(title,...own.map(column=>cell(column,filled(column)?section.labels?.[column.id]||column.label:'')),el(doc,'span'));
      if(source.drop&&move)droppable(box,item=>!!item.key&&item.section!==section.id,source.drop);
      box.append(head,body);view.append(box);
    }
    if(!shown)view.append(el(doc,'p','gws-empty',t(sections.some(section=>section.rows.length)?'sheet.noSearchResults':'common.empty')));
    return view;
  }
  // Text measured before the sheet's font arrives has other widths.
  void doc.fonts?.ready?.then(()=>{if(signal.aborted)return;for(const view of root.querySelectorAll('[data-gws-list]'))delete view.gwsSizes;fit();});
  let observer;const watch=node=>{observer?.disconnect();const Observer=doc.defaultView?.ResizeObserver;if(Observer){observer=new Observer(()=>fit());observer.observe(node);}};
  signal.addEventListener('abort',()=>{observer?.disconnect();closeMenu(false);hideTip();},{once:true});
  return {toolbar,list,menu,closeMenu,sources,hideTip,draggable,droppable,fit,watch,
    reveal(tab){const current=of(tab);current.query='';current.filter='all';}};
}
