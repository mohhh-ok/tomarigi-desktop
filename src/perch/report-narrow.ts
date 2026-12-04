// Under 720px the side list goes under the report and the note's block is a band at the bottom: the same width as
// report.css's `@media (max-width: 719px)`
export const isNarrow = () => window.matchMedia("(max-width: 719px)").matches;
