// Read-only projections of the existing authorized work payload.
export function priorityItems(data) {
 const rows=[]
 for(const c of data.commitments.mine) rows.push({id:'p'+c.id,type:'promise',title:c.text,late:!!c.overdue,urgent:false,href:'/c/'+c.chat_id+'?m='+c.message_id})
 for(const t of [...data.tasks.hot,...data.tasks.new,...data.tasks.review]) rows.push({id:'t'+t.id,type:'task',title:t.title,late:!!t.overdue,urgent:!!t.high_priority,href:'/tasks/'+t.id})
 for(const d of data.deals) rows.push({id:'d'+d.id,type:'deal',title:d.title,late:!!d.overdue,urgent:false,href:'/crm/'+d.id})
 return [...new Map(rows.map(r=>[r.id,r])).values()].sort((a,b)=>Number(b.late)-Number(a.late)||Number(b.urgent)-Number(a.urgent))
}
export const groupSpaces=chats=>chats.filter(c=>!c.is_archived&&['group','channel'].includes(c.type)).sort((a,b)=>Number(!!b.is_pinned)-Number(!!a.is_pinned)||(b.mentions||0)-(a.mentions||0)||(b.unread_count||0)-(a.unread_count||0))
export const matchesText=(query,...fields)=>query.trim().toLocaleLowerCase('ru').split(/\s+/).every(w=>fields.join(' ').toLocaleLowerCase('ru').includes(w))
