// Return type for our applyDecorators wrappers, usable on classes and methods.
export type DocDecorator = (
  target: object,
  propertyKey?: string | symbol,
  descriptor?: PropertyDescriptor,
) => void;
