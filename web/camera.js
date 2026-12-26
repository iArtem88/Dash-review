export function frameAt(frames, p, reduced) {
    const i = frames.findLastIndex(([start]) => start <= p);
    const [start,key,px,py] = frames[i];
    const next = frames[i+1];
    const cursor = px != null;
    let x = px ?? .5, y = py ?? .5;
    if (!reduced && cursor && next && next[2]!=null) {
        const fraction = (p-start)/(next[0]-start);
        x += (next[2]-x) * fraction;
        y += (next[3]-y) * fraction;
    }
    return {key,x,y,cursor};
}
