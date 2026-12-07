"use strict";

globalThis.nebulaAgentSchemaForm = (() => {
  const node = (tag, text) => {
    const element = document.createElement(tag);
    if (text !== undefined) element.textContent = text;
    return element;
  };
  const button = (text, action) => {
    const element = node("button", text);
    element.type = "button";
    element.className = "secondary";
    element.onclick = action;
    return element;
  };

  function defaultValue(schema) {
    if (Object.hasOwn(schema, "const")) return schema.const;
    if (Object.hasOwn(schema, "default")) return structuredClone(schema.default);
    if (schema.type === "object") return {};
    if (schema.type === "array") return [];
    if (schema.type === "boolean") return false;
    if (schema.type === "integer" || schema.type === "number") return schema.minimum ?? 0;
    return "";
  }

  function field(schema, label, initial, changed) {
    if (schema.type === "object") {
      const wrapper = node("fieldset");
      wrapper.append(node("legend", label));
      const children = Object.entries(schema.properties || {}).map(([key, spec]) => {
        const present = Object.hasOwn(initial, key);
        const item = field(spec, key, present ? initial[key] : defaultValue(spec), changed);
        if ((schema.required || []).includes(key)) {
          wrapper.append(item.element);
          return [key, item.read];
        }
        const enable = node("input");
        enable.type = "checkbox";
        enable.checked = present;
        const caption = node("label");
        caption.className = "schema-option";
        caption.append(enable, node("span", key + "（可选）"));
        item.element.hidden = !present;
        enable.onchange = () => {
          item.element.hidden = !enable.checked;
          changed();
        };
        wrapper.append(caption, item.element);
        return [key, () => enable.checked ? item.read() : undefined];
      });
      return {
        element: wrapper,
        read() {
          return Object.fromEntries(children.map(([key, read]) => [key, read()])
            .filter(([, value]) => value !== undefined));
        },
      };
    }

    if (schema.type === "array") {
      const wrapper = node("fieldset");
      wrapper.append(node("legend", label));
      const contents = node("div");
      const items = [];
      const minimum = schema.minItems ?? 0;
      const maximum = schema.maxItems ?? 32;
      const add = button("添加", () => {
        items.push(field(schema.items, "项目", defaultValue(schema.items), changed));
        render();
        changed();
      });
      function render() {
        contents.replaceChildren(...items.map((item, index) => {
          const line = node("div");
          line.className = "schema-array-item";
          const remove = button("删除第 " + (index + 1) + " 项", () => {
            items.splice(index, 1);
            render();
            changed();
          });
          remove.disabled = items.length <= minimum;
          line.append(item.element, remove);
          return line;
        }));
        add.disabled = items.length >= maximum;
      }
      for (const value of initial.slice(0, maximum)) items.push(field(schema.items, "项目", value, changed));
      while (items.length < minimum)
        items.push(field(schema.items, "项目", defaultValue(schema.items), changed));
      render();
      wrapper.append(contents, add);
      return { element: wrapper, read: () => items.map(item => item.read()) };
    }

    const element = node("label");
    element.append(node("span", label));
    if (Object.hasOwn(schema, "const")) {
      element.append(node("code", String(schema.const)));
      return { element, read: () => schema.const };
    }
    if (Array.isArray(schema.enum)) {
      const select = node("select");
      for (const [index, value] of schema.enum.entries()) {
        const option = node("option", String(value));
        option.value = String(index);
        select.append(option);
      }
      select.value = String(Math.max(0, schema.enum.indexOf(initial)));
      select.onchange = changed;
      element.append(select);
      return { element, read: () => schema.enum[Number(select.value)] };
    }
    const input = node("input");
    const numeric = schema.type === "integer" || schema.type === "number";
    input.type = schema.type === "boolean" ? "checkbox" : numeric ? "number" : "text";
    if (schema.type === "boolean") input.checked = initial === true;
    else input.value = initial === undefined ? "" : String(initial);
    if (numeric) {
      input.step = schema.type === "integer" ? "1" : "any";
      if (schema.minimum !== undefined) input.min = String(schema.minimum);
      if (schema.maximum !== undefined) input.max = String(schema.maximum);
    } else if (schema.type === "string" && schema.maxLength !== undefined) {
      input.maxLength = schema.maxLength;
    }
    input.oninput = changed;
    element.append(input);
    return {
      element,
      read() {
        if (schema.type === "boolean") return input.checked;
        if (!numeric) return input.value;
        const value = input.value === "" ? NaN : Number(input.value);
        return Number.isFinite(value) && (schema.type !== "integer" || Number.isSafeInteger(value))
          ? value : null;
      },
    };
  }

  return {
    mount(target, spec, initial, onChange) {
      target.replaceChildren();
      if (!spec?.properties) return;
      const form = field(spec, "参数", initial, () => onChange(form.read()));
      target.append(form.element);
      target.nebulaSchemaRead = () => form.read();
    },
  };
})();
