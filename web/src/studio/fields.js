/* Small form/display adapters: prefer the host-provided shadcn component,
   fall back to the plain DOM element when the host did not hand one over.
   They only need `h` and `kit`, so they are created by a factory instead of
   importing the panel runtime. */

// Form controls are replaced with the BoardUI source implementations (TextField + InputBase / TextareaBase / Checkbox).
// The adapter layer translates legacy value / onChange(e) semantics into react-aria value / onChange(string).
import { Input as BoarduiInput, Textarea as BoarduiTextarea, Checkbox as BoarduiCheckbox, Select as BoarduiSelect, Chip as BoarduiChip, SwitchField as BoarduiSwitchField, DateField as BoarduiDateField, SearchInput as BoarduiSearchInput } from '../boardui/index'

export function createFields({ h, kit, React }) {
    /* Accessible-name fallback: the accessibility-tree probe found inputs with "only a placeholder and no label"
       have an empty name in screen readers (they only announce "edit box"). An aria-label is added here uniformly:
       use an explicit aria-label if given, otherwise label, otherwise placeholder. */
    function withAccessibleName(props) {
      const name = props['aria-label'] ?? props['aria-labelledby'] ?? props.label ?? props.placeholder
      if (name === undefined || name === null || String(name).trim() === '') return props
      return { ...props, 'aria-label': String(name) }
    }
    function TextField(props) {
      return h(BoarduiInput, withAccessibleName(props))
    }
    function TextAreaField(props) {
      return h(BoarduiTextarea, withAccessibleName(props))
    }
    /* Status chip. The legacy form passes the class name via h(ChipField, { className }, text);
       the semantics (blocked / bug / code / normal) are mapped to BoardUI Chip colors by the adapter layer. */
    function ChipField({ className, variant, ...rest }) {
      return h(BoarduiChip, { className, variant, ...rest })
    }
    /* Boolean toggle. The legacy form is h(CheckField, { checked, onChange(e) }), */
    /* while the BoardUI Checkbox uses isSelected + onChange(boolean); the adapter layer translates. */
    function CheckField(props) {
      return h(BoarduiCheckbox, props)
    }
    function optionListOf(children) {
    const out = []
    React.Children.forEach(children, child => {
      if (!React.isValidElement(child)) return
      if (child.type === 'option') {
        out.push({ value: String(child.props.value ?? ''), label: String(React.Children.toArray(child.props.children).join('')) })
      } else if (child.type === 'optgroup') {
        optionListOf(child.props.children).forEach(item => out.push(item))
      }
    })
    return out
  }
  /* Dropdown: call sites pass native <option> children, flattened here to {value,label},
     then handed to the BoardUI Select (the react-aria Select needs id + textValue).
     The sentinel mapping for the empty-string option is done in the adapter layer. */
  function SelectField({ className, children, value, onChange, disabled, ...rest }) {
      const options = optionListOf(children)
      return h(BoarduiSelect, { ...rest, className, options, value, onChange, disabled })
    }

  /* Switch: for instantly-effective booleans such as enable/disable, use the official Switch (not a checkbox) */
  function SwitchToggle(props) {
    return h(BoarduiSwitchField, props)
  }

  /* Date: the official DatePicker (string 'YYYY-MM-DD' in and out) */
  function DateField(props) {
    return h(BoarduiDateField, props)
  }

  /* Search box: the official SearchField (magnifier + clear button + role=searchbox),
     used for the single input in the board toolbar; other text inputs remain Input. */
  /* The search box needs an accessible name too: the probe found it only has a name when a placeholder exists,
     so those without a placeholder (searches on the Requirements / Releases pages) are empty-named in screen readers. */
  function SearchField(props) {
    return h(BoarduiSearchInput, withAccessibleName({ 'aria-label': 'Search', ...props }))
  }

  return { TextField, TextAreaField, ChipField, CheckField, SelectField, SwitchToggle, DateField, SearchField }
}
