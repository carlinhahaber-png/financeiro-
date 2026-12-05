export const validate = (schema, source = 'body') => (req, _res, next) => {
  req.valid = { ...(req.valid ?? {}), [source]: schema.parse(req[source]) };
  next();
};
