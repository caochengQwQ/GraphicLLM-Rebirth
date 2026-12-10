export const embeddedPng =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==';

export const markdownDocument = String.raw`# Markdown reading

[Jump to details](#details)

Read **formatted evidence** with *emphasis*, ~~removed text~~ and an [external link](https://example.com).

- [x] Imported material
- [ ] Follow-up question

| Feature | State | Count |
| :--- | :---: | ---: |
| Tables | Ready | 2 |
| Formulas | Ready | 3 |

Inline formula: $E = mc^2$.

$$
\int_0^1 x^2\,dx = \frac{1}{3}
$$

${'```'}typescript
const answer: number = 42;
console.log(answer);
${'```'}

> A quoted passage remains available for a new branch.

![Embedded pixel](${embeddedPng})

![Remote figure](https://images.example.test/figure.png)

## Details

This passage can be selected and cited after images and formulas.
`;
