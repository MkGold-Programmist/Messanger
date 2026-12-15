// Название, цвет материала, радиус сообщения, форма значка и узор подложки.
export const styles = [
  ['studio','Студия','#6671c6',18,'32%','none'],
  ['space','Орбитальная','#7852c5',22,'50%','radial-gradient(circle at 20% 30%,currentColor 1px,transparent 1.6px)'],
  ['study','Учебная','#367a91',8,'4px','repeating-linear-gradient(0deg,transparent 0 19px,currentColor 20px)'],
  ['office','Деловая','#456389',10,'20%','linear-gradient(90deg,currentColor 1px,transparent 1px)'],
  ['terminal','Терминал','#26765f',4,'2px','repeating-linear-gradient(0deg,transparent 0 5px,currentColor 6px)'],
  ['garden','Сад','#398252',24,'50% 12%','radial-gradient(ellipse at 0 100%,transparent 55%,currentColor 56%,transparent 63%)'],
  ['ocean','Океан','#147991',20,'55% 35%','radial-gradient(ellipse at 50% 0,transparent 58%,currentColor 60%,transparent 67%)'],
  ['paper','Бумага','#966244',6,'3px 30% 3px 3px','radial-gradient(circle,currentColor 1px,transparent 1.5px)'],
  ['gallery','Галерея','#98506b',12,'30% 5%','repeating-linear-gradient(135deg,transparent 0 16px,currentColor 17px)'],
  ['amber','Янтарь','#9c5b27',16,'36% 10%','linear-gradient(30deg,transparent 48%,currentColor 50%,transparent 52%)'],
  ['mono','Монохром','#535c69',9,'50%','repeating-linear-gradient(90deg,transparent 0 14px,currentColor 15px)'],
  ['alpine','Альпийская','#406e72',15,'12% 40%','conic-gradient(from 45deg at 50% 85%,transparent 0 65%,currentColor 66% 78%,transparent 79%)'],
]
export const fonts = {system:'inherit', serif:'Georgia, serif', mono:'ui-monospace, monospace', human:'Verdana, sans-serif'}
export function applyStyle(person) {
  const [id,,ink,radius,shape,pattern] = styles.find(([key]) => key === person?.design) || styles[0]
  const root = document.documentElement
  root.dataset.design = id
  for (const [k,v] of Object.entries({ink,radius:radius+'px',shape,pattern,font:fonts[person?.message_font] || 'inherit',size:(person?.message_size || 15)+'px'}))
    root.style.setProperty('--design-'+k,v)
}

// У каждой темы своя иллюстрация для рабочей вкладки и свой вариант значка ленты.
const glyphs = {
  space:['star','send'], study:['book','draft'], office:['briefcase','list'], terminal:['board','activity'],
  garden:['sunrise','heart'], ocean:['send','activity'], paper:['draft','book'], gallery:['image','grid'],
  amber:['grid','sun'], mono:['board','list'], alpine:['shield','sunrise'],
}
export const themeGlyph = (theme, name) => {
  if (name === 'chats' && Object.hasOwn(glyphs, theme)) return 'chat-' + theme
  const pair = glyphs[theme]
  return pair && name === 'briefcase' ? pair[0] : pair && name === 'feed' ? pair[1] : name
}
