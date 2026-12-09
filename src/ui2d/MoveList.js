/**
 * The move list in SAN, two moves per row:
 *   1.  e4    e5
 *   2.  Nf3   Nc6
 */
export class MoveList {
  #el;
  #controller;

  constructor(el, controller) {
    this.#el = el;
    this.#controller = controller;
    controller.on('change', () => this.render());
    this.render();
  }

  render() {
    const sans = this.#controller.history();
    this.#el.replaceChildren();

    if (sans.length === 0) {
      const empty = document.createElement('li');
      empty.className = 'empty';
      empty.textContent = 'No moves yet';
      this.#el.appendChild(empty);
      return;
    }

    for (let i = 0; i < sans.length; i += 2) {
      const row = document.createElement('li');
      row.append(cell('num', `${i / 2 + 1}.`), cell('w', sans[i]), cell('b', sans[i + 1] ?? ''));
      this.#el.appendChild(row);
    }
    this.#el.querySelectorAll('.w, .b')[sans.length - 1]?.classList.add('last');
    this.#el.scrollTop = this.#el.scrollHeight; // keep the newest move in view
  }
}

function cell(className, text) {
  const span = document.createElement('span');
  span.className = className;
  span.textContent = text;
  return span;
}
