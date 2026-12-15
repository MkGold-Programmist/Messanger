export const COLLECTIONS = [
 {id:'executive',label:'Executive',note:'Графит и строгая геометрия',accent:'graphite',design:'noir',message_font:'golos',wallpaper:'gridfine',colors:['#343942','#616a7a']},
 {id:'nordic',label:'Nordic',note:'Холодные оттенки и мягкие линии',accent:'lagoon',design:'fjord',message_font:'system',wallpaper:'ripple',colors:['#176979','#237987']},
 {id:'editorial',label:'Editorial',note:'Медь и выразительная типографика',accent:'copper',design:'atelier',message_font:'editorial',wallpaper:'linen',colors:['#9b482d','#a95336']},
 {id:'twilight',label:'Twilight',note:'Глубокий индиго и плавный ритм',accent:'indigo',design:'iris',message_font:'golos',wallpaper:'silk',colors:['#5041a5','#6453b8']},
 {id:'heritage',label:'Heritage',note:'Фирменный красный и классика',accent:'red',design:'studio',message_font:'system',wallpaper:'silk',colors:['#d71f2b','#ec2533']},
 {id:'botanical',label:'Botanical',note:'Нефрит и естественные формы',accent:'jade',design:'garden',message_font:'compact',wallpaper:'linen',colors:['#23684c','#287c59']},
]
export const collectionPatch = ({accent,design,message_font,wallpaper}) => ({accent,design,message_font,wallpaper})
