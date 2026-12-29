// Asks for the next frame of a drawing. Where frames come late, as on a machine that paints with
// its processor, it leaves longer and longer gaps, so sending a file never waits for the picture.
export class Pace {
  lag = 17;

  next(draw) {
    const ask = () => {
      const asked = performance.now();
      requestAnimationFrame((t) => {
        this.lag += (Math.min(500, performance.now() - asked) - this.lag) * 0.3;
        draw(t);
      });
    };
    if (this.lag < 45) ask();
    else setTimeout(ask, this.lag * 2);
    return true;
  }
}
