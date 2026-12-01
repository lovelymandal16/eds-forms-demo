/* eslint-env mocha */
/* eslint-disable no-underscore-dangle */
import assert from 'assert';
import sinon from 'sinon';
import { WizardLayout } from '../../blocks/form/components/wizard/wizard.js';
import { generateFormRendition } from '../../blocks/form/form.js';
import { loadRuleEngine } from '../../blocks/form/rules/index.js';
import { createFormInstance } from '../../blocks/form/rules/model/afb-runtime.min.js';

describe('Wizard step validation', () => {
  const wizard = new WizardLayout();
  let originalHlx;

  beforeEach(() => {
    originalHlx = window.hlx;
    window.hlx = { ...originalHlx, codeBasePath: '../..' };
  });

  afterEach(() => {
    document.body.innerHTML = '';
    window.hlx = originalHlx;
  });

  function makeStep({ hidden = false, required = true } = {}) {
    const step = document.createElement('fieldset');
    step.innerHTML = '<div class="field-wrapper"><input type="text"></div>';
    step.querySelector('input').required = required;
    if (hidden) step.firstElementChild.dataset.visible = 'false';
    step._fieldModel = { validate: sinon.spy() };
    document.body.append(step);
    return step;
  }

  it('should validate the step model and focus the first invalid field', () => {
    const step = makeStep();
    assert.strictEqual(wizard.validateContainer(step), false);
    assert.strictEqual(step._fieldModel.validate.callCount, 1);
    assert.strictEqual(document.activeElement, step.querySelector('input'));
  });

  it('should not validate the model when visible inputs are valid', () => {
    const step = makeStep({ required: false });
    assert.strictEqual(wizard.validateContainer(step), true);
    assert.strictEqual(step._fieldModel.validate.callCount, 0);
  });

  it('should preserve native validation when no step model exists', () => {
    const step = makeStep();
    delete step._fieldModel;
    assert.strictEqual(wizard.validateContainer(step), false);
  });

  it('should ignore hidden required inputs', () => {
    const step = makeStep({ hidden: true });
    assert.strictEqual(wizard.validateContainer(step), true);
    assert.strictEqual(step._fieldModel.validate.callCount, 0);
  });

  [
    { fieldType: 'text-input', type: 'string' },
    { fieldType: 'radio-group', type: 'string', enum: ['yes', 'no'] },
    { fieldType: 'checkbox', type: 'boolean', enum: [true, false] },
  ].forEach((fieldDefinition) => {
    it(`should show the required ${fieldDefinition.fieldType} message on Next and allow correction`, async () => {
      const id = `wizard-${fieldDefinition.fieldType}`;
      const message = 'Complete this required field.';
      const definition = {
        id,
        fieldType: 'form',
        adaptiveform: '0.12.1',
        items: [{
          id: `${id}-panel`,
          name: 'wizard',
          fieldType: 'panel',
          ':type': 'wizard',
          items: [{
            id: `${id}-step1`,
            name: 'step1',
            fieldType: 'panel',
            label: { value: 'Step 1' },
            items: [{
              ...fieldDefinition,
              id: `${id}-field`,
              name: 'answer',
              label: { value: 'Answer' },
              required: true,
              constraintMessages: { required: message },
            }],
          }, {
            id: `${id}-step2`,
            name: 'step2',
            fieldType: 'panel',
            label: { value: 'Step 2' },
            items: [{
              id: `${id}-later`,
              name: 'later',
              fieldType: 'text-input',
              required: true,
            }],
          }],
        }],
      };
      const state = createFormInstance(definition).getState(true);
      const form = document.createElement('form');
      form.dataset.id = id;
      form.dataset.source = 'aem';
      await generateFormRendition(state, form, id);
      await loadRuleEngine(state, form, null, generateFormRendition);
      document.body.append(form);
      const next = form.querySelector('.wizard-button-next');
      const input = form.querySelector('input');
      const field = form.querySelector(`[data-id="${id}-field"]`);

      next.click();

      assert.strictEqual(form.querySelector('.current-wizard-step').id, `${id}-step1`);
      assert.ok(field.classList.contains('field-invalid'));
      assert.strictEqual(field.querySelector('.field-description').textContent, message);
      assert.strictEqual(form.querySelector(`[data-id="${id}-later"] .field-description`), null);

      next.click();
      assert.strictEqual(form.querySelector('.current-wizard-step').id, `${id}-step1`);
      assert.strictEqual(field.querySelector('.field-description').textContent, message);

      if (input.type === 'text') {
        input.value = 'Answer';
      } else {
        input.checked = true;
      }
      input.dispatchEvent(new Event('change', { bubbles: true }));
      next.click();

      assert.ok(!field.classList.contains('field-invalid'));
      assert.strictEqual(form.querySelector('.current-wizard-step').id, `${id}-step2`);

      form.querySelector('.wizard-button-prev').click();
      assert.strictEqual(form.querySelector('.current-wizard-step').id, `${id}-step1`);
    });
  });
});
