/// <reference types="cypress" />

declare global {
  namespace Cypress {
    interface Chainable {
      uploadStepFile(name?: string, contents?: Uint8Array): Chainable<void>;
      extractProfile(): Chainable<void>;
      exportSvg(): Chainable<Document>;
    }
  }
}

Cypress.Commands.add('uploadStepFile', (name = 'solids.step', contents?: Uint8Array) => {
  // A fresh name prevents a previous download from satisfying readFile in open mode.
  const fileName = `${Date.now()}-${name}`;
  cy.wrap(fileName, { log: false }).as('stepName');
  // react-dropzone hides the native file picker.
  cy.get('input[type=file]').should('be.enabled').selectFile({
    contents: contents ?? 'cypress/fixtures/solids.step', fileName, mimeType: 'application/step'
  }, { force: true });
  // The first import also loads the CAD worker. Only processing gets its 30 s budget.
  cy.get('[data-testid=main-grid]', { timeout: 30000 }).should('be.visible');
});

Cypress.Commands.add('extractProfile', () => {
  cy.contains('button', 'Extract Profile').should('be.enabled').click();
  cy.contains('1 profile ready').should('be.visible');
  cy.contains('button', 'Export SVG').should('be.enabled');
});

Cypress.Commands.add('exportSvg', () => {
  cy.contains('button', 'Export SVG').should('be.enabled').click();
  return cy.get<string>('@stepName').then(name => {
    const file = name.replace(/\.ste?p$/i, '_profile.svg');
    return cy.readFile(`${Cypress.config('downloadsFolder')}/${file}`, 'utf8').then(xml => {
      const doc = new DOMParser().parseFromString(xml, 'image/svg+xml');
      expect(doc.querySelector('parsererror'), 'well-formed XML').to.equal(null);
      expect(doc.documentElement.localName).to.equal('svg');
      expect(doc.documentElement.namespaceURI).to.equal('http://www.w3.org/2000/svg');
      expect(doc.querySelectorAll('path').length, 'exported contours').to.be.greaterThan(0);
      return doc;
    });
  });
});

export {};
