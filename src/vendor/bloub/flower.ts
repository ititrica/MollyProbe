// MollyProbe floral silhouette. Retains the original Bloub face and motion.
// Six overlapping, round petals share one fill and mask with the flower centre.
function disc(x: number, y: number, radius: number) {
  return `M${x-radius} ${y}a${radius} ${radius} 0 1 0 ${radius*2} 0a${radius} ${radius} 0 1 0 ${-radius*2} 0Z`;
}
export const flowerPath = disc(0,0,60) + Array.from({length:6}, (_,index) => {
  const angle = index * Math.PI / 3 - Math.PI / 2;
  return disc(58 * Math.cos(angle),58 * Math.sin(angle),42);
}).join('');
