// A small motion vocabulary: distinct rhythm without 16 expensive animations.
const effects = {
  prism:'prism', graphite:'soft', red:'radial', orange:'sweep', green:'soft', emerald:'sweep',
  sky:'radial', blue:'prism', violet:'prism', pink:'soft', midnight:'soft', jade:'sweep',
  copper:'sweep', plum:'soft', lagoon:'radial', indigo:'prism',
}
export const appearanceMotion = id => Object.hasOwn(effects,id) ? effects[id] : 'radial'
