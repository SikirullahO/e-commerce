import { forwardRef, useId } from "react";

interface BaseProps {
  label?: string;
  type?: "text" | "number" | "email" | "password" | "textarea";
  className?: string;
}

type InputProps = BaseProps & React.InputHTMLAttributes<HTMLInputElement>;
type TextareaProps = BaseProps &
  React.TextareaHTMLAttributes<HTMLTextAreaElement>;

type Props = InputProps | TextareaProps;

const Input = forwardRef<HTMLInputElement | HTMLTextAreaElement, Props>(
  ({ label, type = "text", className, id, ...props }, ref) => {
    // The label names its field, for screen readers and for clicking.
    const generatedId = useId();
    const fieldId = id ?? generatedId;
    return (
      <div className="w-full">
        {label && (
          <label htmlFor={fieldId} className="block mb-1 font-semibold text-gray-300">
            {label}
          </label>
        )}

        {type === "textarea" ? (
          <textarea
            ref={ref as React.Ref<HTMLTextAreaElement>}
            id={fieldId}
            className={`w-full border outline-none border-gray-700 bg-transparent p-2 rounded-md text-white ${className}`}
            {...(props as TextareaProps)}
          />
        ) : (
          <input
            ref={ref as React.Ref<HTMLInputElement>}
            id={fieldId}
            type={type}
            className={`w-full border outline-none border-gray-700 bg-transparent p-2 rounded-md text-white ${className}`}
            {...(props as InputProps)}
          />
        )}
      </div>
    );
  },
);

Input.displayName = "Input";

export default Input;
