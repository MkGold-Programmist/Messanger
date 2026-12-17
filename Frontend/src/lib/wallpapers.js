import { tr } from './i18n.js'
// Каталог фонов чата. Узорные фоны — SVG-маски из /public/wallpapers.
export const WALLPAPERS = [
  { id: 'doodles', get label() { return tr('Каракули') }, src: '/wallpapers/doodles.svg', size: '360px' },
  { id: 'citadel', get label() { return tr('Крепость') }, src: '/wallpapers/citadel.svg', size: '1300px auto', position: 'bottom center', repeat: 'repeat-x', opacity: 0.55 },
  { id: 'topo', get label() { return tr('Рельеф') }, src: '/wallpapers/topo.svg', size: '480px' },
  { id: 'constellation', get label() { return tr('Созвездия') }, src: '/wallpapers/constellation.svg', size: '420px' },
  { id: 'honeycomb', get label() { return tr('Соты') }, src: '/wallpapers/honeycomb.svg', size: '76px auto' },
  { id: 'waves', get label() { return tr('Волны') }, src: '/wallpapers/waves.svg', size: '160px 40px' },
  { id: 'hatch', get label() { return tr('Штрих') }, css: 'wallpaper-hatch' },
  { id: 'plain', get label() { return tr('Без узора') }, css: 'wallpaper-plain' },
  { id: 'silk', get label() { return tr('Шёлк') }, css: 'wallpaper-silk' },
  { id: 'linen', get label() { return tr('Лён') }, css: 'wallpaper-linen' },
  { id: 'ripple', get label() { return tr('Отражение') }, css: 'wallpaper-ripple' },
  { id: 'gridfine', get label() { return tr('Архитектура') }, css: 'wallpaper-gridfine' },
]

export const findWallpaper = (id) => WALLPAPERS.find((w) => w.id === (id === 'blueprint' ? 'hatch' : id)) || WALLPAPERS[0]
