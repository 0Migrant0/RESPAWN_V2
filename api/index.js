import { createRequire } from "node:module";
var __require = /* @__PURE__ */ createRequire(import.meta.url);

// node_modules/hono/dist/http-exception.js
var HTTPException = class extends Error {
  res;
  status;
  constructor(status = 500, options) {
    super(options?.message, { cause: options?.cause });
    this.res = options?.res;
    this.status = status;
  }
  getResponse() {
    if (this.res)
      return new Response(this.res.body, {
        status: this.status,
        headers: this.res.headers
      });
    return new Response(this.message, { status: this.status });
  }
};

// node_modules/hono/dist/request/constants.js
var GET_MATCH_RESULT = Symbol();

// node_modules/hono/dist/utils/buffer.js
var bufferToFormData = (arrayBuffer, contentType) => {
  return new Response(arrayBuffer, { headers: { "Content-Type": contentType.replace(/^[^;]+/, (mediaType) => mediaType.toLowerCase()) } }).formData();
};

// node_modules/hono/dist/utils/body.js
var MAX_NESTED_OBJECTS = 1e4;
var isRawRequest = (request) => ("headers" in request);
var parseBody = async (request, options = Object.create(null)) => {
  const { all = false, dot = false } = options;
  const mediaType = (isRawRequest(request) ? request.headers : request.raw.headers).get("Content-Type")?.split(";")[0].trim().toLowerCase();
  if (mediaType === "multipart/form-data" || mediaType === "application/x-www-form-urlencoded")
    return parseFormData(request, {
      all,
      dot
    });
  return {};
};
async function parseFormData(request, options) {
  if (!isRawRequest(request) && request.bodyCache.formData)
    return convertFormDataToBodyData(await request.bodyCache.formData, options);
  const headers = isRawRequest(request) ? request.headers : request.raw.headers;
  const arrayBuffer = await request.arrayBuffer();
  const formDataPromise = bufferToFormData(arrayBuffer, headers.get("Content-Type") || "");
  if (!isRawRequest(request))
    request.bodyCache.formData = formDataPromise;
  const formData = await formDataPromise;
  if (formData)
    return convertFormDataToBodyData(formData, options);
  return {};
}
function convertFormDataToBodyData(formData, options) {
  const form = Object.create(null);
  const nestingState = { count: 0 };
  formData.forEach((value, key) => {
    if (!(options.all || key.endsWith("[]")))
      form[key] = value;
    else
      handleParsingAllValues(form, key, value);
  });
  if (options.dot)
    Object.entries(form).forEach(([key, value]) => {
      if (key.includes(".")) {
        handleParsingNestedValues(form, key, value, nestingState);
        delete form[key];
      }
    });
  return form;
}
var handleParsingAllValues = (form, key, value) => {
  if (form[key] !== undefined) {
    if (Array.isArray(form[key]))
      form[key].push(value);
    else
      form[key] = [form[key], value];
  } else if (!key.endsWith("[]"))
    form[key] = value;
  else
    form[key] = [value];
};
var handleParsingNestedValues = (form, key, value, state) => {
  if (/(?:^|\.)(?:__proto__|constructor\.prototype)\./.test(key))
    return;
  let nestedForm = form;
  const keys = key.split(".", 34);
  if (keys.length > 33)
    throwNestingLimitExceeded();
  keys.forEach((key2, index) => {
    if (index === keys.length - 1)
      nestedForm[key2] = value;
    else {
      if (!nestedForm[key2] || typeof nestedForm[key2] !== "object" || Array.isArray(nestedForm[key2]) || nestedForm[key2] instanceof File) {
        if (state.count++ >= MAX_NESTED_OBJECTS)
          throwNestingLimitExceeded();
        nestedForm[key2] = Object.create(null);
      }
      nestedForm = nestedForm[key2];
    }
  });
};
var throwNestingLimitExceeded = () => {
  throw new Error("Nesting limit exceeded");
};

// node_modules/hono/dist/utils/url.js
var splitPath = (path) => {
  const paths = path.split("/");
  if (paths[0] === "")
    paths.shift();
  return paths;
};
var splitRoutingPath = (routePath) => {
  const { groups, path } = extractGroupsFromPath(routePath);
  const paths = splitPath(path);
  return replaceGroupMarks(paths, groups);
};
var extractGroupsFromPath = (path) => {
  const groups = [];
  path = path.replace(/\{[^}]+\}/g, (match, index) => {
    const mark = `@${index}`;
    groups.push([mark, match]);
    return mark;
  });
  return {
    groups,
    path
  };
};
var replaceGroupMarks = (paths, groups) => {
  for (let i = groups.length - 1;i >= 0; i--) {
    const [mark] = groups[i];
    for (let j = paths.length - 1;j >= 0; j--)
      if (paths[j].includes(mark)) {
        paths[j] = paths[j].replace(mark, groups[i][1]);
        break;
      }
  }
  return paths;
};
var patternCache = {};
var getPattern = (label, next) => {
  if (label === "*")
    return "*";
  const match = label.match(/^\:([^\{\}]+)(?:\{(.+)\})?$/);
  if (match) {
    const cacheKey = `${label}#${next}`;
    if (!patternCache[cacheKey]) {
      if (match[2])
        patternCache[cacheKey] = next && next[0] !== ":" && next[0] !== "*" ? [
          cacheKey,
          match[1],
          new RegExp(`^(?:${match[2]})(?=/${next})`)
        ] : [
          label,
          match[1],
          new RegExp(`^(?:${match[2]})$`)
        ];
      else
        patternCache[cacheKey] = [
          label,
          match[1],
          true
        ];
    }
    return patternCache[cacheKey];
  }
  return null;
};
var tryDecode = (str, decoder) => {
  try {
    return decoder(str);
  } catch {
    return str.replace(/(?:%[0-9A-Fa-f]{2})+/g, (match) => {
      try {
        return decoder(match);
      } catch {
        return match;
      }
    });
  }
};
var decodeURIWithPreservedPercent = (value) => decodeURI(value.includes("%25") ? value.replace(/%25/g, "%2525") : value);
var getPath = (request) => {
  const url = request.url;
  const start = url.charCodeAt(0) === 47 ? 0 : url.indexOf("/", url.indexOf(":") + 4);
  let i = start;
  for (;i < url.length; i++) {
    const charCode = url.charCodeAt(i);
    if (charCode === 37) {
      const queryIndex = url.indexOf("?", i);
      const hashIndex = url.indexOf("#", i);
      const end = queryIndex === -1 ? hashIndex === -1 ? undefined : hashIndex : hashIndex === -1 ? queryIndex : Math.min(queryIndex, hashIndex);
      const path = url.slice(start, end);
      const decoded = tryDecode(path, decodeURIWithPreservedPercent);
      if (/%(?![0-9A-Fa-f]{2})/.test(path)) {
        const rewritten = new URL("http://localhost");
        rewritten.pathname = decoded.replace(/[\\\t\n\r]/g, encodeURIComponent);
        if (tryDecode(rewritten.pathname, decodeURIWithPreservedPercent) !== decoded)
          return tryDecode(path.replace(/%(?![0-9A-Fa-f]{2})/g, "%25"), decodeURIWithPreservedPercent);
      }
      return decoded;
    } else if (charCode === 63 || charCode === 35)
      break;
  }
  return url.slice(start, i);
};
var getPathNoStrict = (request) => {
  const result = getPath(request);
  return result.length > 1 && result.at(-1) === "/" ? result.slice(0, -1) : result;
};
var mergePath = (base, sub, ...rest) => {
  if (rest.length)
    sub = mergePath(sub, ...rest);
  return `${base?.[0] === "/" ? "" : "/"}${base}${sub === "/" ? "" : `${base?.at(-1) === "/" ? "" : "/"}${sub?.[0] === "/" ? sub.slice(1) : sub}`}`;
};
var checkOptionalParameter = (path) => {
  if (path.charCodeAt(path.length - 1) !== 63 || !path.includes(":"))
    return null;
  const segments = path.split("/");
  const results = [];
  let basePath = "";
  segments.forEach((segment) => {
    if (segment !== "" && !/\:/.test(segment))
      basePath += "/" + segment;
    else if (/\:/.test(segment)) {
      if (segment.charCodeAt(segment.length - 1) === 63) {
        if (results.length === 0 && basePath === "")
          results.push("/");
        else
          results.push(basePath);
        const optionalSegment = segment.slice(0, -1);
        basePath += "/" + optionalSegment;
        results.push(basePath);
      } else
        basePath += "/" + segment;
    }
  });
  return results.filter((v, i, a) => a.indexOf(v) === i);
};
var tryDecodeURIComponent = (str) => str.indexOf("%") !== -1 ? tryDecode(str, decodeURIComponent_) : str;
var _decodeURI = (value) => {
  if (value.indexOf("+") !== -1)
    value = value.replace(/\+/g, " ");
  return tryDecodeURIComponent(value);
};
var _getQueryParam = (url, key, multiple) => {
  const hashIndex = url.indexOf("#", 8);
  if (hashIndex !== -1)
    url = url.slice(0, hashIndex);
  let encoded;
  if (!multiple && key && !/[%+&=]/.test(key)) {
    const queryIndex = url.indexOf("?", 8);
    let keyIndex2 = queryIndex;
    if (keyIndex2 === -1)
      return;
    if (!url.startsWith(key, keyIndex2 + 1))
      keyIndex2 = url.indexOf(`&${key}`, keyIndex2 + 1);
    while (keyIndex2 !== -1) {
      const trailingKeyCode = url.charCodeAt(keyIndex2 + key.length + 1);
      if (trailingKeyCode === 61 || trailingKeyCode === 38 || isNaN(trailingKeyCode)) {
        if (keyIndex2 > queryIndex && /(?:^|&)[^=&]*[%+]/.test(url.slice(queryIndex + 1, keyIndex2)))
          break;
        if (trailingKeyCode === 61) {
          const valueIndex = keyIndex2 + key.length + 2;
          const endIndex = url.indexOf("&", valueIndex);
          return _decodeURI(url.slice(valueIndex, endIndex === -1 ? undefined : endIndex));
        }
        return "";
      }
      keyIndex2 = url.indexOf(`&${key}`, keyIndex2 + 1);
    }
    encoded = /[%+]/.test(url);
    if (!encoded)
      return;
  }
  const results = Object.create(null);
  encoded ??= /[%+]/.test(url);
  let keyIndex = url.indexOf("?", 8);
  while (keyIndex !== -1) {
    const nextKeyIndex = url.indexOf("&", keyIndex + 1);
    let valueIndex = url.indexOf("=", keyIndex);
    if (valueIndex > nextKeyIndex && nextKeyIndex !== -1)
      valueIndex = -1;
    let name = url.slice(keyIndex + 1, valueIndex === -1 ? nextKeyIndex === -1 ? undefined : nextKeyIndex : valueIndex);
    if (encoded)
      name = _decodeURI(name);
    keyIndex = nextKeyIndex;
    if (name === "")
      continue;
    let value;
    if (valueIndex === -1)
      value = "";
    else {
      value = url.slice(valueIndex + 1, nextKeyIndex === -1 ? undefined : nextKeyIndex);
      if (encoded)
        value = _decodeURI(value);
    }
    if (multiple) {
      if (!(results[name] && Array.isArray(results[name])))
        results[name] = [];
      results[name].push(value);
    } else
      results[name] ??= value;
  }
  return key ? results[key] : results;
};
var getQueryParam = _getQueryParam;
var getQueryParams = (url, key) => {
  return _getQueryParam(url, key, true);
};
var decodeURIComponent_ = decodeURIComponent;

// node_modules/hono/dist/request.js
var HonoRequest = class {
  raw;
  #validatedData;
  #matchResult;
  routeIndex = 0;
  path;
  bodyCache = {};
  constructor(request, path = "/", matchResult = [[]]) {
    this.raw = request;
    this.path = path;
    this.#matchResult = matchResult;
  }
  param(key) {
    return key ? this.#getDecodedParam(key) : this.#getAllDecodedParams();
  }
  #getDecodedParam(key) {
    const paramKey = this.#matchResult[0][this.routeIndex]?.[1][key];
    const param = this.#getParamValue(paramKey);
    return param && tryDecodeURIComponent(param);
  }
  #getAllDecodedParams() {
    const decoded = {};
    const keys = Object.keys(this.#matchResult[0][this.routeIndex]?.[1] ?? {});
    for (const key of keys) {
      const value = this.#getParamValue(this.#matchResult[0][this.routeIndex][1][key]);
      if (value !== undefined)
        decoded[key] = tryDecodeURIComponent(value);
    }
    return decoded;
  }
  #getParamValue(paramKey) {
    return this.#matchResult[1] ? this.#matchResult[1][paramKey] : paramKey;
  }
  query(key) {
    return getQueryParam(this.url, key);
  }
  queries(key) {
    return getQueryParams(this.url, key);
  }
  header(name) {
    if (name)
      return this.raw.headers.get(name) ?? undefined;
    const headerData = Object.create(null);
    this.raw.headers.forEach((value, key) => {
      headerData[key] = value;
    });
    return headerData;
  }
  async parseBody(options) {
    return parseBody(this, options);
  }
  #cachedBody = (key) => {
    const { bodyCache, raw } = this;
    const cachedBody = bodyCache[key];
    if (cachedBody)
      return cachedBody;
    for (const anyCachedKey in bodyCache)
      return bodyCache[anyCachedKey].then((body) => {
        if (anyCachedKey === "json")
          body = JSON.stringify(body);
        const contentType = anyCachedKey === "formData" ? undefined : raw.headers.get("content-type");
        return new Response(body, { headers: contentType ? { "Content-Type": contentType } : undefined })[key]();
      });
    return bodyCache[key] = raw[key]();
  };
  json() {
    return this.#cachedBody("text").then((text) => JSON.parse(text));
  }
  text() {
    return this.#cachedBody("text");
  }
  arrayBuffer() {
    return this.#cachedBody("arrayBuffer");
  }
  bytes() {
    return this.#cachedBody("arrayBuffer").then((buffer) => new Uint8Array(buffer));
  }
  blob() {
    return this.#cachedBody("blob");
  }
  formData() {
    return this.#cachedBody("formData");
  }
  addValidatedData(target, data) {
    (this.#validatedData ??= {})[target] = data;
  }
  valid(target) {
    return this.#validatedData?.[target];
  }
  get url() {
    return this.raw.url;
  }
  get method() {
    return this.raw.method;
  }
  get [GET_MATCH_RESULT]() {
    return this.#matchResult;
  }
  get matchedRoutes() {
    return this.#matchResult[0].map(([[, route]]) => route);
  }
  get routePath() {
    return this.#matchResult[0].map(([[, route]]) => route)[this.routeIndex].path;
  }
};

// node_modules/hono/dist/utils/html.js
var HtmlEscapedCallbackPhase = {
  Stringify: 1,
  BeforeStream: 2,
  Stream: 3
};
var raw = (value, callbacks) => {
  const escapedString = new String(value);
  escapedString.isEscaped = true;
  escapedString.callbacks = callbacks;
  return escapedString;
};
var resolveCallback = async (str, phase, preserveCallbacks, context, buffer) => {
  if (typeof str === "object" && !(str instanceof String)) {
    if (!(str instanceof Promise))
      str = str.toString();
    if (str instanceof Promise)
      str = await str;
  }
  const callbacks = str.callbacks;
  if (!callbacks?.length)
    return Promise.resolve(str);
  if (buffer)
    buffer[0] += str;
  else
    buffer = [str];
  const resStr = Promise.all(callbacks.map((c) => c({
    phase,
    buffer,
    context
  }))).then((res) => Promise.all(res.filter(Boolean).map((str2) => resolveCallback(str2, phase, false, context, buffer))).then(() => buffer[0]));
  if (preserveCallbacks)
    return raw(await resStr, callbacks);
  else
    return resStr;
};

// node_modules/hono/dist/context.js
var TEXT_PLAIN = "text/plain; charset=UTF-8";
var setDefaultContentType = (contentType, headers) => {
  return {
    "Content-Type": contentType,
    ...headers
  };
};
var createResponseInstance = (body, init) => new Response(body, init);
var Context = class {
  #rawRequest;
  #req;
  env = {};
  #var;
  finalized = false;
  error;
  #status;
  #executionCtx;
  #res;
  #layout;
  #renderer;
  #notFoundHandler;
  #preparedHeaders;
  #matchResult;
  #path;
  constructor(req, options) {
    this.#rawRequest = req;
    if (options) {
      this.#executionCtx = options.executionCtx;
      this.env = options.env;
      this.#notFoundHandler = options.notFoundHandler;
      this.#path = options.path;
      this.#matchResult = options.matchResult;
    }
  }
  get req() {
    this.#req ??= new HonoRequest(this.#rawRequest, this.#path, this.#matchResult);
    return this.#req;
  }
  get event() {
    if (this.#executionCtx && "respondWith" in this.#executionCtx)
      return this.#executionCtx;
    else
      throw Error("This context has no FetchEvent");
  }
  get executionCtx() {
    if (this.#executionCtx)
      return this.#executionCtx;
    else
      throw Error("This context has no ExecutionContext");
  }
  get res() {
    return this.#res ||= createResponseInstance(null, { headers: this.#preparedHeaders ??= new Headers });
  }
  set res(_res) {
    if (this.#res && _res) {
      _res = createResponseInstance(_res.body, _res);
      for (const [k, v] of this.#res.headers.entries()) {
        if (k === "content-type")
          continue;
        if (k === "set-cookie") {
          const cookies = this.#res.headers.getSetCookie();
          _res.headers.delete("set-cookie");
          for (const cookie of cookies)
            _res.headers.append("set-cookie", cookie);
        } else
          _res.headers.set(k, v);
      }
    }
    this.#res = _res;
    this.finalized = true;
  }
  render = (...args) => {
    this.#renderer ??= (content) => this.html(content);
    return this.#renderer(...args);
  };
  setLayout = (layout) => this.#layout = layout;
  getLayout = () => this.#layout;
  setRenderer = (renderer) => {
    this.#renderer = renderer;
  };
  header = (name, value, options) => {
    if (this.finalized && !this.#res.bodyUsed)
      this.#res = createResponseInstance(this.#res.body, this.#res);
    const headers = this.#res ? this.#res.headers : this.#preparedHeaders ??= new Headers;
    if (value === undefined)
      headers.delete(name);
    else if (options?.append)
      headers.append(name, value);
    else
      headers.set(name, value);
  };
  status = (status) => {
    this.#status = status;
  };
  set = (key, value) => {
    this.#var ??= /* @__PURE__ */ new Map;
    this.#var.set(key, value);
  };
  get = (key) => {
    return this.#var ? this.#var.get(key) : undefined;
  };
  get var() {
    if (!this.#var)
      return {};
    return Object.fromEntries(this.#var);
  }
  #newResponse(data, arg, headers) {
    let responseHeaders = this.#res ? new Headers(this.#res.headers) : this.#preparedHeaders;
    if (typeof arg === "object" && arg.headers) {
      responseHeaders ??= new Headers;
      for (const [key, value] of new Headers(arg.headers))
        if (key === "set-cookie")
          responseHeaders.append(key, value);
        else
          responseHeaders.set(key, value);
    }
    if (headers) {
      if (!responseHeaders) {
        let count = 0;
        for (const k in headers)
          if (++count > 1 || typeof headers[k] !== "string") {
            responseHeaders = new Headers;
            break;
          }
      }
      if (responseHeaders)
        for (const k in headers) {
          const v = headers[k];
          if (typeof v === "string")
            responseHeaders.set(k, v);
          else {
            responseHeaders.delete(k);
            for (const v2 of v)
              responseHeaders.append(k, v2);
          }
        }
    }
    const status = typeof arg === "number" ? arg : arg?.status ?? this.#status;
    return createResponseInstance(data, {
      status,
      headers: responseHeaders ?? headers
    });
  }
  newResponse = (...args) => this.#newResponse(...args);
  body = (data, arg, headers) => this.#newResponse(data, arg, headers);
  text = (text, arg, headers) => {
    return !this.#preparedHeaders && !this.#status && !arg && !headers && !this.finalized ? new Response(text) : this.#newResponse(text, arg, setDefaultContentType(TEXT_PLAIN, headers));
  };
  json = (object, arg, headers) => {
    return this.#newResponse(JSON.stringify(object), arg, setDefaultContentType("application/json", headers));
  };
  html = (html, arg, headers) => {
    const res = (html2) => this.#newResponse(html2, arg, setDefaultContentType("text/html; charset=UTF-8", headers));
    return typeof html === "object" ? resolveCallback(html, HtmlEscapedCallbackPhase.Stringify, false, {}).then(res) : res(html);
  };
  redirect = (location, status) => {
    const locationString = String(location);
    this.header("Location", !/[^\x00-\xFF]/.test(locationString) ? locationString : encodeURI(locationString));
    return this.newResponse(null, status ?? 302);
  };
  notFound = () => {
    this.#notFoundHandler ??= () => createResponseInstance();
    return this.#notFoundHandler(this);
  };
};

// node_modules/hono/dist/compose.js
var compose = (middleware, onError, onNotFound) => {
  return (context, next) => {
    let index = -1;
    return dispatch(0);
    async function dispatch(i) {
      if (i <= index)
        throw new Error("next() called multiple times");
      index = i;
      let res;
      let isError = false;
      let handler;
      if (middleware[i]) {
        handler = middleware[i][0][0];
        context.req.routeIndex = i;
      } else
        handler = i === middleware.length && next || undefined;
      if (handler)
        try {
          res = await handler(context, () => dispatch(i + 1));
        } catch (err) {
          if (err instanceof Error && onError) {
            context.error = err;
            res = await onError(err, context);
            isError = true;
          } else
            throw err;
        }
      else if (context.finalized === false && onNotFound)
        res = await onNotFound(context);
      if (res && (context.finalized === false || isError))
        context.res = res;
      return context;
    }
  };
};

// node_modules/hono/dist/helper/route/index.js
var matchedRoutes = (c) => c.req[GET_MATCH_RESULT][0].map(([[, route]]) => route);
var routePath = (c, index) => matchedRoutes(c).at(index ?? c.req.routeIndex)?.path ?? "";

// node_modules/hono/dist/router.js
var METHODS = [
  "get",
  "post",
  "put",
  "delete",
  "options",
  "patch",
  "query"
];
var MESSAGE_MATCHER_IS_ALREADY_BUILT = "Can not add a route since the matcher is already built.";
var UnsupportedPathError = class extends Error {
};

// node_modules/hono/dist/utils/constants.js
var COMPOSED_HANDLER = "__COMPOSED_HANDLER";

// node_modules/hono/dist/utils/mount.js
var countTrailingSlashes = (path) => {
  let index = path.length;
  while (index > 0 && path.charCodeAt(index - 1) === 47)
    index--;
  return path.length - index;
};
var getPathPrefixLength = (c, pathPrefix, routePath2) => {
  if (!/[:*]/.test(pathPrefix))
    return pathPrefix.length;
  const path = c.req.path;
  const matchResult = c.req[GET_MATCH_RESULT];
  const paramNames = /* @__PURE__ */ new Set;
  let length = 0;
  for (const part of splitRoutingPath(pathPrefix)) {
    if (part[0] === ":" && part.endsWith("}?"))
      throw new Error(`mount(): Optional regular expression parameters are not supported in "${routePath2}".`);
    const pattern = getPattern(part);
    if (pattern && pattern !== "*") {
      const name = pattern[1];
      if (paramNames.has(name))
        throw new Error(`mount(): Duplicate path parameter "${name}" in "${routePath2}".`);
      paramNames.add(name);
    }
    if (pattern && pattern !== "*" && pattern[2] !== true) {
      const value = matchResult.length === 2 ? matchResult[1][matchResult[0][c.req.routeIndex][1][pattern[1]]] : matchResult[0][c.req.routeIndex][1][pattern[1]];
      length += value.length + 1;
    } else if (pattern || part.endsWith("*")) {
      const end = path.indexOf("/", length + 1);
      length = end === -1 ? path.length : end;
    } else
      length += part.length + 1;
  }
  return length;
};
var createMountedRequest = (c, pathPrefix, routePath2) => {
  if (/[^/]\*$/.test(routePath2))
    throw new Error(`mount(): Wildcard must follow "/" in "${routePath2}".`);
  const prefixLength = getPathPrefixLength(c, pathPrefix, routePath2);
  const path = c.req.path.slice(prefixLength) || "/";
  if (prefixLength > c.req.path.length || path[0] !== "/" || /\/(?:\.|%2e){1,2}(?:\/|$)/i.test(path))
    throw new HTTPException(400, { message: "Invalid mounted path" });
  const rawUrl = c.req.raw.url;
  if (/^[^/?#]*\/\/[^/?#\\]*[?#\\]/.test(rawUrl))
    throw new HTTPException(400, { message: "Invalid mounted path" });
  const rawPathEnd = rawUrl.search(/[?#]/);
  const rawTrailingSlashes = countTrailingSlashes(rawPathEnd === -1 ? rawUrl : rawUrl.slice(0, rawPathEnd));
  if (rawTrailingSlashes > 1 && countTrailingSlashes(c.req.path) === rawTrailingSlashes - 1)
    throw new HTTPException(400, { message: "Invalid mounted path" });
  const url = new URL(rawUrl);
  url.pathname = path.replace(/[\\\t\n\r]/g, encodeURIComponent);
  if (path.includes("%")) {
    let decoded;
    try {
      decoded = decodeURI(path);
    } catch {}
    if (decoded === undefined) {
      if (tryDecode(url.pathname, (value) => decodeURI(value.replace(/%25/g, "%2525"))) !== path)
        throw new HTTPException(400, { message: "Invalid mounted path" });
    }
  }
  return new Request(url, c.req.raw);
};

// node_modules/hono/dist/hono-base.js
var notFoundHandler = (c) => {
  return c.text("404 Not Found", 404);
};
var errorHandler = (err, c) => {
  if ("getResponse" in err) {
    const res = err.getResponse();
    return c.newResponse(res.body, res);
  }
  console.error(err);
  return c.text("Internal Server Error", 500);
};
var Hono = class Hono2 {
  get;
  post;
  put;
  delete;
  options;
  patch;
  query;
  all;
  on;
  use;
  router;
  getPath;
  _basePath = "/";
  #path = "/";
  routes = [];
  constructor(options = {}) {
    [...METHODS, "all"].forEach((method) => {
      this[method] = (args1, ...args) => {
        const methodName = method.toUpperCase();
        if (typeof args1 === "string")
          this.#path = args1;
        else
          this.#addRoute(methodName, this.#path, args1);
        args.forEach((handler) => {
          this.#addRoute(methodName, this.#path, handler);
        });
        return this;
      };
    });
    this.on = (method, path, ...handlers) => {
      for (const p of [path].flat()) {
        this.#path = p;
        for (const m of [method].flat()) {
          const methodName = m.toUpperCase();
          for (const handler of handlers)
            this.#addRoute(methodName, this.#path, handler);
        }
      }
      return this;
    };
    this.use = (arg1, ...handlers) => {
      if (typeof arg1 === "string")
        this.#path = arg1;
      else {
        this.#path = "*";
        handlers.unshift(arg1);
      }
      handlers.forEach((handler) => {
        this.#addRoute("ALL", this.#path, handler);
      });
      return this;
    };
    const { strict, ...optionsWithoutStrict } = options;
    Object.assign(this, optionsWithoutStrict);
    this.getPath = strict ?? true ? options.getPath ?? getPath : getPathNoStrict;
  }
  #clone() {
    const clone = new Hono2({
      router: this.router,
      getPath: this.getPath
    });
    clone.errorHandler = this.errorHandler;
    clone.#notFoundHandler = this.#notFoundHandler;
    clone.routes = this.routes;
    return clone;
  }
  #notFoundHandler = notFoundHandler;
  errorHandler = errorHandler;
  route(path, app) {
    const subApp = this.basePath(path);
    app.routes.map((r) => {
      let handler;
      if (app.errorHandler === errorHandler)
        handler = r.handler;
      else {
        handler = async (c, next) => (await compose([], app.errorHandler)(c, () => r.handler(c, next))).res;
        handler[COMPOSED_HANDLER] = r.handler;
      }
      subApp.#addRoute(r.method, r.path, handler, r.basePath);
    });
    return this;
  }
  basePath(path) {
    const subApp = this.#clone();
    subApp._basePath = mergePath(this._basePath, path);
    return subApp;
  }
  onError = (handler) => {
    this.errorHandler = handler;
    return this;
  };
  notFound = (handler) => {
    this.#notFoundHandler = handler;
    return this;
  };
  mount(path, applicationHandler, options) {
    let replaceRequest;
    let optionHandler;
    if (options) {
      if (typeof options === "function")
        optionHandler = options;
      else {
        optionHandler = options.optionHandler;
        if (options.replaceRequest === false)
          replaceRequest = (request) => request;
        else
          replaceRequest = options.replaceRequest;
      }
    }
    const getOptions = optionHandler ? (c) => {
      const options2 = optionHandler(c);
      return Array.isArray(options2) ? options2 : [options2];
    } : (c) => {
      let executionContext = undefined;
      try {
        executionContext = c.executionCtx;
      } catch {}
      return [c.env, executionContext];
    };
    const defaultReplaceRequest = (c) => {
      const mountedRoutePath = routePath(c);
      return createMountedRequest(c, mountedRoutePath.replace(/\/?\*$/, ""), mountedRoutePath);
    };
    const handler = async (c, next) => {
      const res = await applicationHandler(replaceRequest ? replaceRequest(c.req.raw) : defaultReplaceRequest(c), ...getOptions(c));
      if (res)
        return res;
      await next();
    };
    this.#addRoute("ALL", mergePath(path, "*"), handler);
    return this;
  }
  #addRoute(method, path, handler, baseRoutePath) {
    path = mergePath(this._basePath, path);
    const r = {
      basePath: baseRoutePath !== undefined ? mergePath(this._basePath, baseRoutePath) : this._basePath,
      path,
      method,
      handler
    };
    this.router.add(method, path, [handler, r]);
    this.routes.push(r);
  }
  #handleError(err, c) {
    if (err instanceof Error)
      return this.errorHandler(err, c);
    throw err;
  }
  #dispatch(request, executionCtx, env, method) {
    if (method === "HEAD")
      return (async () => new Response(null, await this.#dispatch(request, executionCtx, env, "GET")))();
    const path = this.getPath(request, { env });
    const matchResult = this.router.match(method, path);
    const c = new Context(request, {
      path,
      matchResult,
      env,
      executionCtx,
      notFoundHandler: this.#notFoundHandler
    });
    if (matchResult[0].length === 1) {
      let res;
      try {
        res = matchResult[0][0][0][0](c, async () => {
          c.res = await this.#notFoundHandler(c);
        });
      } catch (err) {
        return this.#handleError(err, c);
      }
      return res instanceof Promise ? res.then((resolved) => resolved || (c.finalized ? c.res : this.#notFoundHandler(c))).catch((err) => this.#handleError(err, c)) : res ?? this.#notFoundHandler(c);
    }
    const composed = compose(matchResult[0], this.errorHandler, this.#notFoundHandler);
    return (async () => {
      try {
        const context = await composed(c);
        if (!context.finalized)
          throw new Error("Context is not finalized. Did you forget to return a Response object or `await next()`?");
        return context.res;
      } catch (err) {
        return this.#handleError(err, c);
      }
    })();
  }
  fetch = (request, ...rest) => {
    return this.#dispatch(request, rest[1], rest[0], request.method);
  };
  request = (input, requestInit, Env, executionCtx) => {
    if (input instanceof Request)
      return this.fetch(requestInit ? new Request(input, requestInit) : input, Env, executionCtx);
    input = input.toString();
    return this.fetch(new Request(/^https?:\/\//.test(input) ? input : `http://localhost${mergePath("/", input)}`, requestInit), Env, executionCtx);
  };
  fire = () => {
    addEventListener("fetch", (event) => {
      event.respondWith(this.#dispatch(event.request, event, undefined, event.request.method));
    });
  };
};

// node_modules/hono/dist/router/utils.js
var createNullObject = () => Object.create(null);

// node_modules/hono/dist/router/reg-exp-router/matcher.js
var emptyParam = [];
function match(method, path) {
  const matchers = this.buildAllMatchers();
  const match2 = (method2, path2) => {
    const matcher = matchers[method2] || matchers["ALL"];
    const staticMatch = matcher[2][path2];
    if (staticMatch)
      return staticMatch;
    const match3 = path2.match(matcher[0]);
    if (!match3)
      return [[], emptyParam];
    const index = match3.indexOf("", 1);
    return [matcher[1][index], match3];
  };
  this.match = match2;
  return match2(method, path);
}

// node_modules/hono/dist/router/reg-exp-router/node.js
var LABEL_REG_EXP_STR = "[^/]+";
var ONLY_WILDCARD_REG_EXP_STR = "[^]*";
var TAIL_WILDCARD_REG_EXP_STR = "(?:|/[^]*)";
var PATH_ERROR = Symbol();
var regExpMetaChars = /* @__PURE__ */ new Set(".\\+*[^]$()");
function compareKey(a, b) {
  if (a.length === 1)
    return b.length === 1 ? a < b ? -1 : 1 : -1;
  if (b.length === 1)
    return 1;
  if (a === "[^]*" || a === "(?:|/[^]*)")
    return b === "[^]*" ? -1 : 1;
  else if (b === "[^]*" || b === "(?:|/[^]*)")
    return -1;
  if (a === "[^/]+")
    return 1;
  else if (b === "[^/]+")
    return -1;
  return a.length === b.length ? a < b ? -1 : 1 : b.length - a.length;
}
var Node = class Node2 {
  #index;
  #varIndex;
  #children = createNullObject();
  insert(tokens, index, paramMap, context, keys) {
    let node = this;
    for (let i = 0, len = tokens.length;i < len; i++) {
      const token = tokens[i];
      const pattern = token.length === 1 ? token === "*" ? i === len - 1 ? [
        "",
        "",
        ONLY_WILDCARD_REG_EXP_STR
      ] : [
        "",
        "",
        LABEL_REG_EXP_STR
      ] : null : token === "/*" ? [
        "",
        "",
        TAIL_WILDCARD_REG_EXP_STR
      ] : token.match(/^\:([^\{\}]+)(?:\{(.+)\})?$/);
      let nextNode;
      if (pattern) {
        const name = pattern[1];
        let regexpStr = pattern[2] || "[^/]+";
        if (name && pattern[2]) {
          if (new RegExp(regexpStr).test(""))
            throw PATH_ERROR;
          regexpStr = regexpStr.replace(/^\((?!\?:)(?=[^)]+\)$)/, "(?:");
          if (/\((?!\?:)/.test(regexpStr))
            throw PATH_ERROR;
          if (regexpStr.length === 1 && regExpMetaChars.has(regexpStr))
            throw PATH_ERROR;
        }
        keys.push(regexpStr);
        nextNode = node.#children[regexpStr];
        if (!nextNode) {
          if (regexpStr !== "[^]*" && regexpStr !== "(?:|/[^]*)") {
            for (const k in node.#children)
              if ((regexpStr.length > 1 || k.length > 1) && k !== "[^]*" && k !== "(?:|/[^]*)")
                throw PATH_ERROR;
          }
          nextNode = node.#children[regexpStr] = new Node2;
        }
        if (name !== "") {
          nextNode.#varIndex ??= context.varIndex++;
          paramMap.push([name, nextNode.#varIndex]);
        }
      } else {
        keys.push(token);
        nextNode = node.#children[token];
        if (!nextNode) {
          for (const k in node.#children)
            if (k.length > 1 && k !== "[^]*" && k !== "(?:|/[^]*)")
              throw PATH_ERROR;
          nextNode = node.#children[token] = new Node2;
        }
      }
      node = nextNode;
    }
    if (node.#index !== undefined)
      throw PATH_ERROR;
    node.#index = index;
  }
  buildRegExpStr() {
    const strList = Object.keys(this.#children).sort(compareKey).map((k) => {
      const c = this.#children[k];
      const childStr = c.buildRegExpStr();
      return childStr === "" ? "" : (typeof c.#varIndex === "number" ? `(${k})@${c.#varIndex}` : regExpMetaChars.has(k) ? `\\${k}` : k) + childStr;
    }).filter(Boolean);
    if (typeof this.#index === "number" && this.#index !== -1)
      strList.unshift(`#${this.#index}`);
    if (strList.length === 0)
      return "";
    if (strList.length === 1)
      return strList[0];
    return "(?:" + strList.join("|") + ")";
  }
};

// node_modules/hono/dist/router/reg-exp-router/trie.js
var Trie = class {
  #context = { varIndex: 0 };
  #root = new Node;
  #index = 0;
  paths = createNullObject();
  insert(path, isStatic) {
    const keys = [];
    if (isStatic) {
      this.#root.insert(path.split(""), -1, [], this.#context, keys);
      this.paths[path] = [
        -1,
        [],
        keys
      ];
      return;
    }
    const paramAssoc = [];
    const groups = [];
    let markedPath = path;
    for (let i = 0;; ) {
      let replaced = false;
      markedPath = markedPath.replace(/\{(?:\{[\d,]+\}|[^}])+\}/g, (m) => {
        const mark = `@\\${i}`;
        groups[i] = [mark, m];
        i++;
        replaced = true;
        return mark;
      });
      if (!replaced)
        break;
    }
    const tokens = markedPath.match(/(?::[^\/]+)|(?:\/\*$)|./gs) || [];
    for (let i = groups.length - 1;i >= 0; i--) {
      const [mark] = groups[i];
      for (let j = tokens.length - 1;j >= 0; j--)
        if (tokens[j].indexOf(mark) !== -1) {
          tokens[j] = tokens[j].replace(mark, groups[i][1]);
          break;
        }
    }
    this.#root.insert(tokens, this.#index, paramAssoc, this.#context, keys);
    this.paths[path] = [
      this.#index++,
      paramAssoc,
      keys
    ];
  }
  buildRegExp() {
    let regexp = this.#root.buildRegExpStr();
    if (regexp === "")
      return [
        /^$/,
        [],
        []
      ];
    let captureIndex = 0;
    const indexReplacementMap = [];
    const paramReplacementMap = [];
    regexp = regexp.replace(/#(\d+)|@(\d+)|\.\*\$/g, (_, handlerIndex, paramIndex) => {
      if (handlerIndex !== undefined) {
        indexReplacementMap[++captureIndex] = Number(handlerIndex);
        return "$()";
      }
      if (paramIndex !== undefined) {
        paramReplacementMap[Number(paramIndex)] = ++captureIndex;
        return "";
      }
      return "";
    });
    return [
      new RegExp(`^${regexp}`),
      indexReplacementMap,
      paramReplacementMap
    ];
  }
};

// node_modules/hono/dist/router/reg-exp-router/router.js
function endsWithWildcard(keys) {
  const tail = keys[keys.length - 1];
  return tail === "[^]*" || tail === "(?:|/[^]*)";
}
function covers(wildcard, target) {
  const last = wildcard.length - 1;
  for (let i = 0;i < last; i++)
    if (wildcard[i] !== target[i])
      return false;
  return wildcard[last] === "[^]*" || target.length === last || target[last] === "/";
}
var RegExpRouter = class {
  name = "RegExpRouter";
  #handlers;
  #tries;
  constructor() {
    this.#handlers = { ["ALL"]: [] };
    this.#tries = { ["ALL"]: new Trie };
  }
  #insertPath(method, path) {
    try {
      this.#tries[method].insert(path, !/\*|\/:/.test(path));
    } catch (e) {
      throw e === PATH_ERROR ? new UnsupportedPathError(path) : e;
    }
  }
  add(method, path, handler) {
    const handlers = this.#handlers;
    if (!handlers)
      throw new Error(MESSAGE_MATCHER_IS_ALREADY_BUILT);
    const tries = this.#tries;
    if (!handlers[method]) {
      tries[method] = new Trie;
      handlers[method] = [...handlers["ALL"]];
      for (const p in tries["ALL"].paths)
        this.#insertPath(method, p);
    }
    if (path === "/*")
      path = "*";
    const methods = method === "ALL" ? Object.keys(handlers) : [method];
    const paths = checkOptionalParameter(path) || [path];
    for (const path2 of paths)
      for (const m of methods) {
        if (!tries[m].paths[path2])
          this.#insertPath(m, path2);
        handlers[m].push([handler, path2]);
      }
  }
  match = match;
  buildAllMatchers() {
    const matchers = createNullObject();
    for (const method of Object.keys(this.#handlers))
      matchers[method] = this.#buildMatcher(method);
    this.#handlers = this.#tries = undefined;
    return matchers;
  }
  #buildMatcher(method) {
    const handlers = this.#handlers[method];
    const trie = this.#tries[method];
    const staticMap = createNullObject();
    const handlerData = [];
    const [regexp, indexReplacementMap, paramReplacementMap] = trie.buildRegExp();
    const own = createNullObject();
    const entries = handlers.map(([h, p], i) => {
      (own[p] ??= []).push(i);
      return [h, trie.paths[p][1].reduceRight((map, [key, varIndex]) => {
        map[key] = paramReplacementMap[varIndex];
        return map;
      }, createNullObject())];
    });
    const wildcards = Object.keys(own).filter((p) => endsWithWildcard(trie.paths[p][2]));
    for (const path in trie.paths) {
      const [index, , keys] = trie.paths[path];
      const indexes = [...own[path]];
      for (const p of wildcards)
        if (p !== path && covers(trie.paths[p][2], keys))
          indexes.push(...own[p]);
      const data = indexes.sort((a, b) => a - b).map((i) => entries[i]);
      if (index === -1) {
        const last = Math.max(-1, ...data.flatMap(([, map]) => Object.values(map)));
        staticMap[path] = [data, last === -1 ? emptyParam : path.match(regexp).slice(0, last + 1)];
      } else
        handlerData[index] = data;
    }
    return [
      regexp,
      indexReplacementMap.map((i) => handlerData[i]),
      staticMap
    ];
  }
};

// node_modules/hono/dist/router/smart-router/router.js
var SmartRouter = class {
  name = "SmartRouter";
  #routers = [];
  #routes = [];
  constructor(init) {
    this.#routers = init.routers;
  }
  add(method, path, handler) {
    if (!this.#routes)
      throw new Error(MESSAGE_MATCHER_IS_ALREADY_BUILT);
    this.#routes.push([
      method,
      path,
      handler
    ]);
  }
  match(method, path) {
    if (!this.#routes)
      throw new Error("Fatal error");
    const routers = this.#routers;
    const routes = this.#routes;
    const len = routers.length;
    let i = 0;
    let res;
    for (;i < len; i++) {
      const router = routers[i];
      try {
        for (let i2 = 0, len2 = routes.length;i2 < len2; i2++)
          router.add(...routes[i2]);
        res = router.match(method, path);
      } catch (e) {
        if (e instanceof UnsupportedPathError)
          continue;
        throw e;
      }
      this.match = router.match.bind(router);
      this.#routers = [router];
      this.#routes = undefined;
      break;
    }
    if (i === len)
      throw new Error("Fatal error");
    this.name = `SmartRouter + ${this.activeRouter.name}`;
    return res;
  }
  get activeRouter() {
    if (this.#routes || this.#routers.length !== 1)
      throw new Error("No active router has been determined yet.");
    return this.#routers[0];
  }
};

// node_modules/hono/dist/router/trie-router/node.js
var emptyParams = createNullObject();
var order = 0;
var Node3 = class Node4 {
  #methods = [];
  #children = createNullObject();
  #patterns = [];
  #pattern;
  #params = emptyParams;
  insert(method, path, handler) {
    let curNode = this;
    const parts = splitRoutingPath(path);
    const possibleKeys = /* @__PURE__ */ new Set;
    let i = 0;
    for (const p of parts) {
      const nextP = parts[++i];
      const pattern = getPattern(p, nextP) || (nextP === undefined && p && p.indexOf("*") === p.length - 1 ? p : null);
      const isParam = Array.isArray(pattern);
      const key = isParam ? pattern[0] : pattern || p;
      const child = curNode.#children[key] ||= new Node4;
      if (pattern && !child.#pattern) {
        child.#pattern = pattern;
        curNode.#patterns.push(child);
      }
      curNode = child;
      if (isParam)
        possibleKeys.add(pattern[1]);
    }
    const methodMap = createNullObject();
    methodMap[method] = {
      handler,
      possibleKeys: [...possibleKeys],
      score: ++order
    };
    curNode.#methods.push(methodMap);
  }
  #pushHandlerSets(handlerSets, node, method, nodeParams, params) {
    for (let i = 0, len = node.#methods.length;i < len; i++) {
      const m = node.#methods[i];
      const handlerSet = m[method] || m["ALL"];
      if (handlerSet) {
        handlerSet.params = createNullObject();
        handlerSets.push(handlerSet);
        for (let i2 = 0, len2 = handlerSet.possibleKeys.length;i2 < len2; i2++) {
          const key = handlerSet.possibleKeys[i2];
          handlerSet.params[key] = params?.[key] && !i2 ? params[key] : nodeParams[key] ?? params?.[key];
        }
      }
    }
  }
  search(method, path) {
    const handlerSets = [];
    this.#params = emptyParams;
    let curNodes = [this];
    const parts = splitPath(path);
    const curNodesQueue = [];
    const len = parts.length;
    let partOffsets = null;
    for (let i = 0;i < len; i++) {
      const part = parts[i];
      const isLast = i === len - 1;
      const tempNodes = [];
      for (let j = 0, len2 = curNodes.length;j < len2; j++) {
        const node = curNodes[j];
        const nextNode = node.#children[part];
        if (nextNode) {
          nextNode.#params = node.#params;
          if (isLast) {
            if (nextNode.#children["*"])
              this.#pushHandlerSets(handlerSets, nextNode.#children["*"], method, node.#params);
            this.#pushHandlerSets(handlerSets, nextNode, method, node.#params);
          } else
            tempNodes.push(nextNode);
        }
        for (const child of node.#patterns) {
          const pattern = child.#pattern;
          const params = node.#params === emptyParams ? {} : { ...node.#params };
          if (typeof pattern === "string") {
            if (pattern === "*" || part.startsWith(pattern.slice(0, -1))) {
              this.#pushHandlerSets(handlerSets, child, method, node.#params);
              if (pattern === "*") {
                child.#params = params;
                tempNodes.push(child);
              }
            }
            continue;
          }
          const [, name, matcher] = pattern;
          if (!part && matcher === true)
            continue;
          if (matcher !== true) {
            if (!partOffsets) {
              partOffsets = [];
              let offset = path[0] === "/" ? 1 : 0;
              for (let p = 0;p < len; p++) {
                partOffsets[p] = offset;
                offset += parts[p].length + 1;
              }
            }
            const restPathString = path.slice(partOffsets[i]);
            const m = matcher.exec(restPathString);
            if (m) {
              if (!Object.hasOwn(params, name))
                params[name] = m[0];
              this.#pushHandlerSets(handlerSets, child, method, node.#params, params);
              if (m[0].length === restPathString.length && child.#children["*"])
                this.#pushHandlerSets(handlerSets, child.#children["*"], method, node.#params, params);
              for (const _ in child.#children) {
                child.#params = params;
                const componentCount = m[0].match(/\//g)?.length ?? 0;
                (curNodesQueue[componentCount] ||= []).push(child);
                break;
              }
              continue;
            }
          }
          if (matcher === true || matcher.test(part)) {
            if (!Object.hasOwn(params, name))
              params[name] = part;
            if (isLast) {
              this.#pushHandlerSets(handlerSets, child, method, params, node.#params);
              if (child.#children["*"])
                this.#pushHandlerSets(handlerSets, child.#children["*"], method, params, node.#params);
            } else {
              child.#params = params;
              tempNodes.push(child);
            }
          }
        }
      }
      const shifted = curNodesQueue.shift();
      curNodes = shifted ? tempNodes.concat(shifted) : tempNodes;
    }
    if (handlerSets[1])
      handlerSets.sort((a, b) => {
        return a.score - b.score;
      });
    return [handlerSets.map(({ handler, params }) => [handler, params])];
  }
};

// node_modules/hono/dist/router/trie-router/router.js
var TrieRouter = class {
  name = "TrieRouter";
  #node = new Node3;
  add(method, path, handler) {
    for (const result of checkOptionalParameter(path) || [path])
      this.#node.insert(method, result, handler);
  }
  match(method, path) {
    return this.#node.search(method, path);
  }
};

// node_modules/hono/dist/hono.js
var Hono3 = class extends Hono {
  constructor(options = {}) {
    super(options);
    this.router = options.router ?? new SmartRouter({ routers: [new RegExpRouter, new TrieRouter] });
  }
};

// node_modules/hono/dist/middleware/body-limit/index.js
var ERROR_MESSAGE = "Payload Too Large";
var bodyLimit = (options) => {
  const onError = options.onError || (() => {
    const res = new Response(ERROR_MESSAGE, { status: 413 });
    throw new HTTPException(413, { res });
  });
  const maxSize = options.maxSize;
  return async function bodyLimit2(c, next) {
    if (!c.req.raw.body)
      return next();
    const hasTransferEncoding = c.req.raw.headers.has("transfer-encoding");
    if (c.req.raw.headers.has("content-length") && !hasTransferEncoding)
      return parseInt(c.req.raw.headers.get("content-length") || "0", 10) > maxSize ? onError(c) : next();
    let size = 0;
    let buffer = /* @__PURE__ */ new Uint8Array(0);
    const rawReader = c.req.raw.body.getReader();
    for (;; ) {
      const { done, value } = await rawReader.read();
      if (done)
        break;
      const offset = size;
      size += value.length;
      if (size > maxSize)
        return onError(c);
      if (size > buffer.length) {
        const grown = new Uint8Array(Math.min(maxSize, Math.max(size, buffer.length * 2)));
        grown.set(buffer.subarray(0, offset));
        buffer = grown;
      }
      buffer.set(value, offset);
    }
    c.req.raw = new Request(c.req.raw, { body: buffer.subarray(0, size) });
    return next();
  };
};

// src/worker/auth.ts
var COOKIE = "respawn_session";
var ITERATIONS = 1e5;
var SESSION_HOURS = 12;
var MAX_FAILED = 5;
var LOCK_MINUTES = 15;
var enc = new TextEncoder;
function toBase64(bytes) {
  let binary = "";
  for (const byte of bytes)
    binary += String.fromCharCode(byte);
  return btoa(binary);
}
function fromBase64(value) {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0;i < binary.length; i += 1)
    bytes[i] = binary.charCodeAt(i);
  return bytes;
}
async function hashSecret(secret) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), "PBKDF2", false, [
    "deriveBits"
  ]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations: ITERATIONS }, key, 256);
  return `pbkdf2$${ITERATIONS}$${toBase64(salt)}$${toBase64(new Uint8Array(bits))}`;
}
async function verifySecret(secret, stored) {
  if (!stored)
    return false;
  const [scheme, rawIterations, rawSalt, rawHash] = stored.split("$");
  if (scheme !== "pbkdf2" || !rawIterations || !rawSalt || !rawHash)
    return false;
  const iterations = Number(rawIterations);
  if (!Number.isFinite(iterations) || iterations < 1e4 || iterations > 2000000)
    return false;
  try {
    const key = await crypto.subtle.importKey("raw", enc.encode(secret), "PBKDF2", false, [
      "deriveBits"
    ]);
    const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: fromBase64(rawSalt), iterations }, key, 256);
    const expected = fromBase64(rawHash);
    const actual = new Uint8Array(bits);
    if (expected.length !== actual.length)
      return false;
    let diff = 0;
    for (let i = 0;i < expected.length; i += 1)
      diff |= expected[i] ^ actual[i];
    return diff === 0;
  } catch {
    return false;
  }
}
async function sha2562(value) {
  const digest = await crypto.subtle.digest("SHA-256", enc.encode(value));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
function newToken() {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return toBase64(bytes).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}
function readCookie(request, name) {
  const header = request.headers.get("Cookie");
  if (!header)
    return null;
  for (const part of header.split(";")) {
    const [key, ...rest] = part.trim().split("=");
    if (key === name)
      return rest.join("=") || null;
  }
  return null;
}
function sessionCookie(token, request) {
  const secure = new URL(request.url).protocol === "https:";
  return [
    `${COOKIE}=${token}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    `Max-Age=${SESSION_HOURS * 3600}`,
    secure ? "Secure" : ""
  ].filter(Boolean).join("; ");
}
function clearedCookie() {
  return `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`;
}
var sessionTokenHeader = "x-session-token";
var sessionCookieName = COOKIE;
var sessionHours = SESSION_HOURS;
var maxFailedAttempts = MAX_FAILED;
var lockMinutes = LOCK_MINUTES;
function sameOrigin(request, env) {
  const fetchSite = request.headers.get("Sec-Fetch-Site");
  if (fetchSite === "same-origin" || fetchSite === "none")
    return true;
  if (fetchSite && fetchSite !== "same-site")
    return false;
  const origin = request.headers.get("Origin");
  if (!origin)
    return true;
  try {
    const actual = new URL(origin);
    if (env.APP_ORIGIN)
      return actual.origin === new URL(env.APP_ORIGIN).origin;
    const requestUrl = new URL(request.url);
    const hosts = [
      request.headers.get("X-Forwarded-Host"),
      request.headers.get("Host"),
      requestUrl.host
    ].flatMap((value) => value ? value.split(",") : []).map((value) => value.trim().toLowerCase()).filter(Boolean);
    return hosts.includes(actual.host.toLowerCase());
  } catch {
    return false;
  }
}

// src/shared/names.ts
var TATWEEL_AND_JOINERS = /[\u0640\u200c\u200d]/g;
var ARABIC_MARKS = /[\u0610-\u061a\u064b-\u065f\u0670\u06d6-\u06ed]/g;
var ALEF_FORMS = /[\u0622\u0623\u0625\u0671]/g;
function nameKey(value) {
  return value.normalize("NFKC").toLowerCase().replace(TATWEEL_AND_JOINERS, "").replace(ARABIC_MARKS, "").replace(ALEF_FORMS, "ا").replace(/\u0649/g, "ي").replace(/\u0629/g, "ه").replace(/\s+/g, " ").trim();
}

// src/worker/schema.ts
var schemaVersion = "0001";
var schemaStatements = [
  `CREATE TABLE IF NOT EXISTS staff (
    id               TEXT PRIMARY KEY,
    full_name        TEXT NOT NULL,
    role             TEXT NOT NULL CHECK (role IN ('superadmin','admin','employee')),
    login_kind       TEXT NOT NULL CHECK (login_kind IN ('email','username')),
    email            TEXT,
    username         TEXT,
    password_hash    TEXT,
    pin_hash         TEXT,
    phone            TEXT,
    hourly_rate_minor INTEGER CHECK (hourly_rate_minor IS NULL OR hourly_rate_minor >= 0),
    status           TEXT NOT NULL DEFAULT 'active'
                       CHECK (status IN ('active','suspended','archived')),
    failed_attempts  INTEGER NOT NULL DEFAULT 0,
    locked_until     TEXT,
    last_login_at    TEXT,
    created_by       TEXT REFERENCES staff(id),
    created_at       TEXT NOT NULL,
    updated_at       TEXT NOT NULL,
    deleted_at       TEXT,
    CHECK (
      (login_kind = 'email'    AND email    IS NOT NULL AND password_hash IS NOT NULL) OR
      (login_kind = 'username' AND username IS NOT NULL AND pin_hash      IS NOT NULL)
    )
  ) STRICT`,
  `CREATE UNIQUE INDEX IF NOT EXISTS staff_email_uq    ON staff(email)    WHERE email    IS NOT NULL`,
  `CREATE UNIQUE INDEX IF NOT EXISTS staff_username_uq ON staff(username) WHERE username IS NOT NULL`,
  `CREATE INDEX IF NOT EXISTS staff_role_idx ON staff(role, status)`,
  `CREATE TABLE IF NOT EXISTS staff_sessions (
    id           TEXT PRIMARY KEY,
    staff_id     TEXT NOT NULL REFERENCES staff(id) ON DELETE CASCADE,
    token_hash   TEXT NOT NULL UNIQUE,
    created_at   TEXT NOT NULL,
    last_seen_at TEXT NOT NULL,
    expires_at   TEXT NOT NULL,
    revoked_at   TEXT,
    ip           TEXT,
    user_agent   TEXT
  ) STRICT`,
  `CREATE INDEX IF NOT EXISTS staff_sessions_staff_idx ON staff_sessions(staff_id, expires_at)`,
  `CREATE TABLE IF NOT EXISTS settings (
    id                        TEXT PRIMARY KEY CHECK (id = 'default'),
    cafe_name                 TEXT NOT NULL,
    currency                  TEXT NOT NULL DEFAULT 'SYP',
    currency_symbol           TEXT NOT NULL DEFAULT 'ل.س',
    currency_decimals         INTEGER NOT NULL DEFAULT 0 CHECK (currency_decimals BETWEEN 0 AND 2),
    timezone                  TEXT NOT NULL DEFAULT 'Asia/Damascus',
    default_locale            TEXT NOT NULL DEFAULT 'ar' CHECK (default_locale IN ('ar','en')),
    tax_rate_bp               INTEGER NOT NULL DEFAULT 0 CHECK (tax_rate_bp BETWEEN 0 AND 10000),
    tax_inclusive             INTEGER NOT NULL DEFAULT 0 CHECK (tax_inclusive IN (0,1)),
    max_session_minutes       INTEGER NOT NULL DEFAULT 1440 CHECK (max_session_minutes BETWEEN 15 AND 1440),
    rounding_minutes          INTEGER NOT NULL DEFAULT 1 CHECK (rounding_minutes IN (1,5,10,15,30)),
    minimum_charge_minutes    INTEGER NOT NULL DEFAULT 0 CHECK (minimum_charge_minutes BETWEEN 0 AND 240),
    closing_time              TEXT NOT NULL DEFAULT '04:00',
    approval_threshold_minor  INTEGER NOT NULL DEFAULT 500000 CHECK (approval_threshold_minor >= 0),
    receipt_number_prefix     TEXT NOT NULL DEFAULT 'RSP',
    receipt_footer            TEXT,
    ewallet_name              TEXT,
    ewallet_address           TEXT,
    ewallet_qr_r2_key         TEXT,
    updated_by                TEXT REFERENCES staff(id),
    updated_at                TEXT NOT NULL
  ) STRICT`,
  `CREATE TABLE IF NOT EXISTS shifts (
    id                 TEXT PRIMARY KEY,
    staff_id           TEXT NOT NULL REFERENCES staff(id),
    register           TEXT NOT NULL DEFAULT 'main',
    opened_at          TEXT NOT NULL,
    closed_at          TEXT,
    opening_float_minor INTEGER NOT NULL DEFAULT 0 CHECK (opening_float_minor >= 0),
    expected_minor      INTEGER,
    counted_minor       INTEGER,
    variance_minor      INTEGER,
    notes              TEXT,
    status             TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','closed')),
    closed_by          TEXT REFERENCES staff(id),
    CHECK ((status = 'open'   AND closed_at IS NULL)
        OR (status = 'closed' AND closed_at IS NOT NULL))
  ) STRICT`,
  `CREATE INDEX IF NOT EXISTS shifts_open_idx ON shifts(status, opened_at)`,
  `CREATE INDEX IF NOT EXISTS shifts_staff_idx ON shifts(staff_id, opened_at)`,
  `CREATE TABLE IF NOT EXISTS shift_tenders (
    shift_id       TEXT NOT NULL REFERENCES shifts(id) ON DELETE CASCADE,
    method         TEXT NOT NULL CHECK (method IN ('cash','card','ewallet','transfer','other')),
    expected_minor INTEGER NOT NULL DEFAULT 0,
    counted_minor  INTEGER,
    variance_minor INTEGER,
    note           TEXT,
    PRIMARY KEY (shift_id, method)
  ) STRICT`,
  `CREATE TABLE IF NOT EXISTS device_types (
    id                TEXT PRIMARY KEY,
    code              TEXT NOT NULL UNIQUE,
    name              TEXT NOT NULL,
    hourly_rate_minor INTEGER NOT NULL CHECK (hourly_rate_minor >= 0),
    min_minutes       INTEGER NOT NULL DEFAULT 0 CHECK (min_minutes BETWEEN 0 AND 240),
    sort_order        INTEGER NOT NULL DEFAULT 0,
    active            INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1)),
    created_at        TEXT NOT NULL,
    updated_at        TEXT NOT NULL
  ) STRICT`,
  `CREATE TABLE IF NOT EXISTS devices (
    id             TEXT PRIMARY KEY,
    device_type_id TEXT NOT NULL REFERENCES device_types(id),
    label          TEXT NOT NULL,
    serial         TEXT,
    status         TEXT NOT NULL DEFAULT 'available'
                     CHECK (status IN ('available','maintenance','retired')),
    notes          TEXT,
    created_at     TEXT NOT NULL,
    updated_at     TEXT NOT NULL,
    deleted_at     TEXT
  ) STRICT`,
  `CREATE UNIQUE INDEX IF NOT EXISTS devices_label_uq ON devices(label) WHERE deleted_at IS NULL`,
  `CREATE INDEX IF NOT EXISTS devices_type_idx ON devices(device_type_id, status)`,
  `CREATE TABLE IF NOT EXISTS cafe_tables (
    id                TEXT PRIMARY KEY,
    name              TEXT NOT NULL,
    zone              TEXT NOT NULL DEFAULT 'main'
                        CHECK (zone IN ('main','vip','outdoor','counter')),
    seats             INTEGER NOT NULL DEFAULT 2 CHECK (seats BETWEEN 1 AND 30),
    hourly_rate_minor INTEGER CHECK (hourly_rate_minor IS NULL OR hourly_rate_minor >= 0),
    sort_order        INTEGER NOT NULL DEFAULT 0,
    active            INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1)),
    created_at        TEXT NOT NULL,
    updated_at        TEXT NOT NULL,
    deleted_at        TEXT
  ) STRICT`,
  `CREATE UNIQUE INDEX IF NOT EXISTS cafe_tables_name_uq ON cafe_tables(name) WHERE deleted_at IS NULL`,
  `CREATE TABLE IF NOT EXISTS cafe_table_devices (
    table_id   TEXT NOT NULL REFERENCES cafe_tables(id) ON DELETE CASCADE,
    device_id  TEXT NOT NULL REFERENCES devices(id)     ON DELETE CASCADE,
    slot_label TEXT,
    PRIMARY KEY (table_id, device_id)
  ) STRICT`,
  `CREATE UNIQUE INDEX IF NOT EXISTS cafe_table_devices_device_uq ON cafe_table_devices(device_id)`,
  `CREATE TABLE IF NOT EXISTS product_categories (
    id         TEXT PRIMARY KEY,
    name       TEXT NOT NULL,
    name_en    TEXT,
    kind       TEXT NOT NULL DEFAULT 'cafe'
                 CHECK (kind IN ('cafe','snack','service','other')),
    sort_order INTEGER NOT NULL DEFAULT 0,
    active     INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1)),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  ) STRICT`,
  `CREATE TABLE IF NOT EXISTS products (
    id           TEXT PRIMARY KEY,
    category_id  TEXT NOT NULL REFERENCES product_categories(id),
    name         TEXT NOT NULL,
    name_en      TEXT,
    sku          TEXT,
    price_minor  INTEGER NOT NULL CHECK (price_minor >= 0),
    cost_minor   INTEGER CHECK (cost_minor IS NULL OR cost_minor >= 0),
    taxable      INTEGER NOT NULL DEFAULT 1 CHECK (taxable IN (0,1)),
    available    INTEGER NOT NULL DEFAULT 1 CHECK (available IN (0,1)),
    sort_order   INTEGER NOT NULL DEFAULT 0,
    created_at   TEXT NOT NULL,
    updated_at   TEXT NOT NULL,
    deleted_at   TEXT
  ) STRICT`,
  `CREATE UNIQUE INDEX IF NOT EXISTS products_sku_uq ON products(sku) WHERE sku IS NOT NULL AND deleted_at IS NULL`,
  `CREATE INDEX IF NOT EXISTS products_cat_idx ON products(category_id, available)`,
  `CREATE TABLE IF NOT EXISTS bookings (
    id              TEXT PRIMARY KEY,
    code            TEXT NOT NULL UNIQUE,
    customer_name   TEXT NOT NULL,
    customer_phone  TEXT,
    table_id        TEXT REFERENCES cafe_tables(id),
    starts_at       TEXT NOT NULL,
    ends_at         TEXT NOT NULL,
    status          TEXT NOT NULL DEFAULT 'confirmed'
                      CHECK (status IN ('pending','confirmed','seated','completed','cancelled','no_show')),
    source          TEXT NOT NULL DEFAULT 'walk_in'
                      CHECK (source IN ('walk_in','phone','online')),
    expected_guests INTEGER NOT NULL DEFAULT 1 CHECK (expected_guests BETWEEN 1 AND 30),
    notes           TEXT,
    created_by      TEXT NOT NULL REFERENCES staff(id),
    created_at      TEXT NOT NULL,
    updated_at      TEXT NOT NULL,
    cancelled_at    TEXT,
    cancel_reason   TEXT,
    cancelled_by    TEXT REFERENCES staff(id),
    CHECK (ends_at > starts_at)
  ) STRICT`,
  `CREATE INDEX IF NOT EXISTS bookings_table_time_idx ON bookings(table_id, starts_at)`,
  `CREATE INDEX IF NOT EXISTS bookings_time_idx ON bookings(starts_at, status)`,
  `CREATE TABLE IF NOT EXISTS booking_devices (
    booking_id        TEXT NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
    device_id         TEXT NOT NULL REFERENCES devices(id),
    hourly_rate_minor INTEGER NOT NULL CHECK (hourly_rate_minor >= 0),
    PRIMARY KEY (booking_id, device_id)
  ) STRICT`,
  `CREATE TABLE IF NOT EXISTS play_sessions (
    id                TEXT PRIMARY KEY,
    booking_id        TEXT REFERENCES bookings(id),
    table_id          TEXT REFERENCES cafe_tables(id),
    status            TEXT NOT NULL DEFAULT 'open'
                        CHECK (status IN ('open','closed','void')),
    started_at        TEXT NOT NULL,
    planned_end_at    TEXT,
    ended_at          TEXT,
    billed_minutes    INTEGER CHECK (billed_minutes IS NULL OR billed_minutes BETWEEN 0 AND 1440),
    time_amount_minor INTEGER NOT NULL DEFAULT 0,
    items_amount_minor INTEGER NOT NULL DEFAULT 0,
    discount_minor    INTEGER NOT NULL DEFAULT 0,
    tax_minor         INTEGER NOT NULL DEFAULT 0,
    total_minor       INTEGER NOT NULL DEFAULT 0,
    paid_minor        INTEGER NOT NULL DEFAULT 0,
    balance_minor     INTEGER NOT NULL DEFAULT 0,
    opened_by         TEXT NOT NULL REFERENCES staff(id),
    closed_by         TEXT REFERENCES staff(id),
    shift_id          TEXT REFERENCES shifts(id),
    close_reason      TEXT CHECK (close_reason IS NULL OR close_reason IN ('normal','void','system')),
    notes             TEXT,
    created_at        TEXT NOT NULL,
    updated_at        TEXT NOT NULL,
    CHECK ((status = 'open' AND ended_at IS NULL) OR (status <> 'open' AND ended_at IS NOT NULL))
  ) STRICT`,
  `CREATE INDEX IF NOT EXISTS play_sessions_open_idx  ON play_sessions(status, table_id)`,
  `CREATE INDEX IF NOT EXISTS play_sessions_shift_idx ON play_sessions(shift_id)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS play_sessions_one_open_per_table
    ON play_sessions(table_id) WHERE status = 'open'`,
  `CREATE TABLE IF NOT EXISTS session_devices (
    id                TEXT PRIMARY KEY,
    session_id        TEXT NOT NULL REFERENCES play_sessions(id) ON DELETE CASCADE,
    device_id         TEXT NOT NULL REFERENCES devices(id),
    hourly_rate_minor INTEGER NOT NULL CHECK (hourly_rate_minor >= 0),
    minutes_billed    INTEGER NOT NULL DEFAULT 0 CHECK (minutes_billed BETWEEN 0 AND 1440),
    amount_minor      INTEGER NOT NULL DEFAULT 0,
    added_at          TEXT NOT NULL,
    released_at       TEXT,
    added_by          TEXT NOT NULL REFERENCES staff(id)
  ) STRICT`,
  `CREATE INDEX IF NOT EXISTS session_devices_session_idx ON session_devices(session_id)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS session_devices_live_uq ON session_devices(device_id) WHERE released_at IS NULL`,
  `CREATE TABLE IF NOT EXISTS orders (
    id                TEXT PRIMARY KEY,
    session_id        TEXT REFERENCES play_sessions(id),
    table_id          TEXT REFERENCES cafe_tables(id),
    kind              TEXT NOT NULL CHECK (kind IN ('session','counter','takeaway')),
    status            TEXT NOT NULL DEFAULT 'open'
                        CHECK (status IN ('open','settled','void')),
    subtotal_minor        INTEGER NOT NULL DEFAULT 0,
    item_discount_minor   INTEGER NOT NULL DEFAULT 0,
    order_discount_minor  INTEGER NOT NULL DEFAULT 0,
    tax_minor             INTEGER NOT NULL DEFAULT 0,
    total_minor           INTEGER NOT NULL DEFAULT 0,
    paid_minor            INTEGER NOT NULL DEFAULT 0,
    shift_id          TEXT REFERENCES shifts(id),
    created_by        TEXT NOT NULL REFERENCES staff(id),
    created_at        TEXT NOT NULL,
    updated_at        TEXT NOT NULL,
    settled_at        TEXT,
    voided_at         TEXT,
    void_reason       TEXT,
    CHECK ((kind = 'session') = (session_id IS NOT NULL))
  ) STRICT`,
  `CREATE INDEX IF NOT EXISTS orders_open_idx    ON orders(status, created_at)`,
  `CREATE INDEX IF NOT EXISTS orders_session_idx ON orders(session_id)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS orders_one_open_per_session
    ON orders(session_id) WHERE status = 'open' AND session_id IS NOT NULL`,
  `CREATE TABLE IF NOT EXISTS order_items (
    id                  TEXT PRIMARY KEY,
    order_id            TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
    seq                 INTEGER NOT NULL,
    product_id          TEXT REFERENCES products(id),
    name_snapshot       TEXT NOT NULL,
    category_snapshot   TEXT,
    qty                 INTEGER NOT NULL CHECK (qty BETWEEN 1 AND 99),
    unit_price_minor    INTEGER NOT NULL CHECK (unit_price_minor >= 0),
    line_discount_minor INTEGER NOT NULL DEFAULT 0,
    line_total_minor    INTEGER NOT NULL,
    note                TEXT,
    status              TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','void')),
    void_reason         TEXT,
    voided_by           TEXT REFERENCES staff(id),
    voided_at           TEXT,
    approval_by         TEXT REFERENCES staff(id),
    added_by            TEXT NOT NULL REFERENCES staff(id),
    created_at          TEXT NOT NULL,
    updated_at          TEXT NOT NULL,
    deleted_at          TEXT,
    CHECK (status = 'active' OR voided_at IS NOT NULL)
  ) STRICT`,
  `CREATE UNIQUE INDEX IF NOT EXISTS order_items_seq_uq  ON order_items(order_id, seq)`,
  `CREATE INDEX IF NOT EXISTS order_items_order_idx ON order_items(order_id, status)`,
  `CREATE TABLE IF NOT EXISTS events (
    id            TEXT PRIMARY KEY,
    title         TEXT NOT NULL,
    description   TEXT,
    starts_at     TEXT NOT NULL,
    ends_at       TEXT,
    zone          TEXT,
    capacity      INTEGER NOT NULL DEFAULT 0 CHECK (capacity >= 0),
    price_minor   INTEGER NOT NULL DEFAULT 0 CHECK (price_minor >= 0),
    status        TEXT NOT NULL DEFAULT 'draft'
                    CHECK (status IN ('draft','published','cancelled','completed')),
    created_by    TEXT NOT NULL REFERENCES staff(id),
    created_at    TEXT NOT NULL,
    updated_at    TEXT NOT NULL,
    cancelled_at  TEXT,
    cancel_reason TEXT,
    CHECK (ends_at IS NULL OR ends_at > starts_at)
  ) STRICT`,
  `CREATE INDEX IF NOT EXISTS events_time_idx   ON events(starts_at, status)`,
  `CREATE INDEX IF NOT EXISTS events_status_idx ON events(status, starts_at)`,
  `CREATE TABLE IF NOT EXISTS event_tickets (
    id             TEXT PRIMARY KEY,
    event_id       TEXT NOT NULL REFERENCES events(id),
    code           TEXT NOT NULL UNIQUE,
    customer_name  TEXT NOT NULL,
    customer_phone TEXT,
    seats          INTEGER NOT NULL DEFAULT 1 CHECK (seats BETWEEN 1 AND 20),
    amount_minor   INTEGER NOT NULL DEFAULT 0 CHECK (amount_minor >= 0),
    status         TEXT NOT NULL DEFAULT 'reserved'
                     CHECK (status IN ('reserved','paid','checked_in','cancelled','no_show')),
    created_by     TEXT NOT NULL REFERENCES staff(id),
    created_at     TEXT NOT NULL,
    updated_at     TEXT NOT NULL,
    checked_in_at  TEXT,
    cancelled_at   TEXT
  ) STRICT`,
  `CREATE INDEX IF NOT EXISTS event_tickets_event_idx ON event_tickets(event_id, status)`,
  `CREATE TABLE IF NOT EXISTS payments (
    id              TEXT PRIMARY KEY,
    booking_id      TEXT REFERENCES bookings(id),
    session_id      TEXT REFERENCES play_sessions(id),
    order_id        TEXT REFERENCES orders(id),
    event_ticket_id TEXT REFERENCES event_tickets(id),
    shift_id        TEXT REFERENCES shifts(id),
    amount_minor    INTEGER NOT NULL CHECK (amount_minor > 0),
    direction       INTEGER NOT NULL CHECK (direction IN (1,-1)),
    kind            TEXT NOT NULL CHECK (kind IN ('deposit','part','settle','refund','adjustment')),
    method          TEXT NOT NULL CHECK (method IN ('cash','card','ewallet','transfer','other')),
    reference       TEXT,
    note            TEXT,
    taken_by        TEXT NOT NULL REFERENCES staff(id),
    approved_by     TEXT REFERENCES staff(id),
    created_at      TEXT NOT NULL,
    voided_at       TEXT,
    void_reason     TEXT,
    CHECK ((CASE WHEN session_id IS NOT NULL THEN 1 ELSE 0 END)
         + (CASE WHEN order_id IS NOT NULL THEN 1 ELSE 0 END)
         + (CASE WHEN booking_id IS NOT NULL THEN 1 ELSE 0 END)
         + (CASE WHEN event_ticket_id IS NOT NULL THEN 1 ELSE 0 END) >= 1),
    CHECK (kind <> 'refund' OR direction = -1)
  ) STRICT`,
  `CREATE INDEX IF NOT EXISTS payments_session_idx ON payments(session_id, created_at)`,
  `CREATE INDEX IF NOT EXISTS payments_order_idx   ON payments(order_id, created_at)`,
  `CREATE INDEX IF NOT EXISTS payments_booking_idx ON payments(booking_id, created_at)`,
  `CREATE INDEX IF NOT EXISTS payments_shift_idx   ON payments(shift_id, method)`,
  `CREATE INDEX IF NOT EXISTS payments_day_idx     ON payments(created_at)`,
  `CREATE TABLE IF NOT EXISTS coupons (
    id                       TEXT PRIMARY KEY,
    code                     TEXT NOT NULL,
    description              TEXT,
    scope                    TEXT NOT NULL CHECK (scope IN ('order','items','devices','all')),
    discount_type            TEXT NOT NULL CHECK (discount_type IN ('percent','fixed')),
    percent_bp               INTEGER CHECK (percent_bp BETWEEN 1 AND 10000),
    fixed_minor              INTEGER CHECK (fixed_minor > 0),
    max_uses                 INTEGER CHECK (max_uses IS NULL OR max_uses > 0),
    used_count               INTEGER NOT NULL DEFAULT 0,
    max_uses_per_customer    INTEGER NOT NULL DEFAULT 1,
    min_subtotal_minor       INTEGER NOT NULL DEFAULT 0,
    min_qty                  INTEGER NOT NULL DEFAULT 0,
    min_devices              INTEGER NOT NULL DEFAULT 0,
    stackable                INTEGER NOT NULL DEFAULT 0 CHECK (stackable IN (0,1)),
    applies_to_device_type_id TEXT REFERENCES device_types(id),
    applies_to_category_id    TEXT REFERENCES product_categories(id),
    valid_from               TEXT,
    valid_to                 TEXT,
    active                   INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1)),
    created_by               TEXT NOT NULL REFERENCES staff(id),
    created_at               TEXT NOT NULL,
    updated_at               TEXT NOT NULL,
    deleted_at               TEXT,
    CHECK ((discount_type = 'percent' AND percent_bp IS NOT NULL AND fixed_minor IS NULL)
        OR (discount_type = 'fixed'   AND fixed_minor IS NOT NULL AND percent_bp IS NULL)),
    CHECK (valid_to IS NULL OR valid_from IS NULL OR valid_to > valid_from)
  ) STRICT`,
  `CREATE UNIQUE INDEX IF NOT EXISTS coupons_code_uq ON coupons(code) WHERE deleted_at IS NULL`,
  `CREATE INDEX IF NOT EXISTS coupons_active_idx ON coupons(active, valid_to)`,
  `CREATE TABLE IF NOT EXISTS coupon_targets (
    coupon_id   TEXT NOT NULL REFERENCES coupons(id) ON DELETE CASCADE,
    target_type TEXT NOT NULL CHECK (target_type IN ('product','category','device','device_type')),
    target_id   TEXT NOT NULL,
    PRIMARY KEY (coupon_id, target_type, target_id)
  ) STRICT`,
  `CREATE TABLE IF NOT EXISTS coupon_redemptions (
    id              TEXT PRIMARY KEY,
    coupon_id       TEXT NOT NULL REFERENCES coupons(id),
    order_id        TEXT REFERENCES orders(id),
    session_id      TEXT REFERENCES play_sessions(id),
    event_ticket_id TEXT REFERENCES event_tickets(id),
    customer_key    TEXT,
    amount_minor    INTEGER NOT NULL CHECK (amount_minor >= 0),
    lines_json      TEXT NOT NULL,
    redeemed_by     TEXT NOT NULL REFERENCES staff(id),
    created_at      TEXT NOT NULL,
    voided_at       TEXT,
    CHECK ((CASE WHEN order_id IS NOT NULL THEN 1 ELSE 0 END)
         + (CASE WHEN session_id IS NOT NULL THEN 1 ELSE 0 END)
         + (CASE WHEN event_ticket_id IS NOT NULL THEN 1 ELSE 0 END) >= 1)
  ) STRICT`,
  `CREATE INDEX IF NOT EXISTS coupon_redemptions_coupon_idx ON coupon_redemptions(coupon_id, created_at)`,
  `CREATE INDEX IF NOT EXISTS coupon_redemptions_customer_idx ON coupon_redemptions(coupon_id, customer_key)`,
  `CREATE TABLE IF NOT EXISTS receipts (
    id                 TEXT PRIMARY KEY,
    kind               TEXT NOT NULL CHECK (kind IN ('session','order','event','refund','shift','z_report')),
    number             TEXT NOT NULL UNIQUE,
    seq_date           TEXT NOT NULL,
    seq_no             INTEGER NOT NULL,
    session_id         TEXT REFERENCES play_sessions(id),
    order_id           TEXT REFERENCES orders(id),
    event_ticket_id    TEXT REFERENCES event_tickets(id),
    shift_id           TEXT REFERENCES shifts(id),
    subtotal_minor     INTEGER NOT NULL DEFAULT 0,
    item_discount_minor INTEGER NOT NULL DEFAULT 0,
    order_discount_minor INTEGER NOT NULL DEFAULT 0,
    tax_minor          INTEGER NOT NULL DEFAULT 0,
    total_minor        INTEGER NOT NULL,
    paid_minor         INTEGER NOT NULL DEFAULT 0,
    refund_minor       INTEGER NOT NULL DEFAULT 0 CHECK (refund_minor >= 0),
    currency           TEXT NOT NULL,
    payload_json       TEXT NOT NULL,
    pdf_r2_key         TEXT,
    issued_by          TEXT NOT NULL REFERENCES staff(id),
    issued_at          TEXT NOT NULL,
    reprint_count      INTEGER NOT NULL DEFAULT 0,
    last_reprint_at    TEXT,
    voided_at          TEXT,
    void_reason        TEXT
  ) STRICT`,
  `CREATE UNIQUE INDEX IF NOT EXISTS receipts_seq_uq ON receipts(seq_date, seq_no)`,
  `CREATE INDEX IF NOT EXISTS receipts_issued_idx ON receipts(issued_at)`,
  `CREATE INDEX IF NOT EXISTS receipts_session_idx ON receipts(session_id)`,
  `CREATE TABLE IF NOT EXISTS report_runs (
    id            TEXT PRIMARY KEY,
    kind          TEXT NOT NULL CHECK (kind IN ('daily','weekly','monthly','shift','custom')),
    format        TEXT NOT NULL CHECK (format IN ('pdf','xlsx')),
    period_start  TEXT NOT NULL,
    period_end    TEXT NOT NULL,
    filters_json  TEXT,
    status        TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','ready','failed')),
    r2_key        TEXT,
    bytes         INTEGER,
    error         TEXT,
    generated_by  TEXT NOT NULL REFERENCES staff(id),
    created_at    TEXT NOT NULL,
    completed_at  TEXT
  ) STRICT`,
  `CREATE INDEX IF NOT EXISTS report_runs_created_idx ON report_runs(created_at)`,
  `CREATE TABLE IF NOT EXISTS backups (
    id                 TEXT PRIMARY KEY,
    kind               TEXT NOT NULL CHECK (kind IN ('manual','scheduled','pre_migration')),
    status             TEXT NOT NULL DEFAULT 'pending'
                       CHECK (status IN ('pending','ready','failed','restored')),
    schema_version     INTEGER NOT NULL,
    r2_key             TEXT,
    bytes              INTEGER,
    table_counts_json  TEXT,
    checksum           TEXT,
    note               TEXT,
    created_by         TEXT REFERENCES staff(id),
    created_at         TEXT NOT NULL,
    completed_at       TEXT,
    restore_tested_at  TEXT
  ) STRICT`,
  `CREATE INDEX IF NOT EXISTS backups_created_idx ON backups(created_at)`,
  `CREATE TABLE IF NOT EXISTS audit_log (
    id          TEXT PRIMARY KEY,
    actor_id    TEXT REFERENCES staff(id),
    actor_role  TEXT,
    action      TEXT NOT NULL,
    entity_type TEXT NOT NULL,
    entity_id   TEXT NOT NULL,
    before_json TEXT,
    after_json  TEXT,
    ip          TEXT,
    created_at  TEXT NOT NULL
  ) STRICT`,
  `CREATE INDEX IF NOT EXISTS audit_entity_idx ON audit_log(entity_type, entity_id, created_at)`,
  `CREATE INDEX IF NOT EXISTS audit_actor_idx  ON audit_log(actor_id, created_at)`,
  `CREATE INDEX IF NOT EXISTS audit_action_idx ON audit_log(action, created_at)`,
  `CREATE TABLE IF NOT EXISTS _schema_migrations (
    version    TEXT PRIMARY KEY,
    applied_at TEXT NOT NULL
  ) STRICT`
];
function createTableStatement(table, as = table) {
  const prefix = `CREATE TABLE IF NOT EXISTS ${table} (`;
  const found = schemaStatements.find((sql) => sql.startsWith(prefix));
  return found ? found.replace(prefix, `CREATE TABLE "${as}" (`) : null;
}
var schemaMigrations = [
  {
    version: "0001",
    legacyVersions: ["0003"],
    apply: async (db) => {
      const column = await db.prepare(`SELECT COUNT(*) AS n FROM pragma_table_info('play_sessions')
            WHERE name = 'table_rate_minor'`).first();
      if (Number(column?.n ?? 0) > 0)
        return;
      await db.prepare("ALTER TABLE play_sessions ADD COLUMN table_rate_minor INTEGER NOT NULL DEFAULT 0").run();
    }
  },
  {
    version: "0002",
    apply: async (db) => {
      const column = await db.prepare(`SELECT COUNT(*) AS n FROM pragma_table_info('staff_sessions')
            WHERE name = 'device_id'`).first();
      if (Number(column?.n ?? 0) > 0)
        return;
      await db.prepare("ALTER TABLE staff_sessions ADD COLUMN device_id TEXT").run();
    }
  },
  {
    version: "0003",
    apply: async (db) => {
      await db.prepare(`          CREATE TABLE IF NOT EXISTS app_secrets (
            name       TEXT PRIMARY KEY,
            value      TEXT NOT NULL,
            created_at TEXT NOT NULL
          ) STRICT`).run();
    }
  },
  {
    version: "0004",
    apply: async (db) => {
      await db.prepare(`CREATE TABLE IF NOT EXISTS approval_attempts (
            staff_id        TEXT PRIMARY KEY REFERENCES staff(id) ON DELETE CASCADE,
            failed_attempts INTEGER NOT NULL DEFAULT 0,
            locked_until    TEXT,
            updated_at      TEXT NOT NULL
          ) STRICT`).run();
    }
  },
  {
    version: "0005",
    apply: async (db) => {
      const column = await db.prepare(`SELECT "notnull" AS nn FROM pragma_table_info('play_sessions')
            WHERE name = 'table_id'`).first();
      if (!column || Number(column.nn) === 0)
        return;
      await db.batch([
        db.prepare("DROP INDEX IF EXISTS play_sessions_open_idx"),
        db.prepare("DROP INDEX IF EXISTS play_sessions_one_open_per_table"),
        db.prepare("ALTER TABLE play_sessions DROP COLUMN table_id"),
        db.prepare("ALTER TABLE play_sessions ADD COLUMN table_id TEXT REFERENCES cafe_tables(id)"),
        db.prepare("CREATE INDEX IF NOT EXISTS play_sessions_open_idx ON play_sessions(status, table_id)"),
        db.prepare(`CREATE UNIQUE INDEX IF NOT EXISTS play_sessions_one_open_per_table
             ON play_sessions(table_id) WHERE status = 'open'`)
      ]);
    }
  },
  {
    version: "0006",
    apply: async (db) => {
      await db.batch([
        db.prepare(`CREATE TABLE IF NOT EXISTS loyalty_customers (
              id                   TEXT PRIMARY KEY,
              card_code            TEXT NOT NULL UNIQUE,
              name                 TEXT NOT NULL,
              phone                TEXT,
              notes                TEXT,
              points_balance       INTEGER NOT NULL DEFAULT 0 CHECK (points_balance >= 0),
              lifetime_points      INTEGER NOT NULL DEFAULT 0 CHECK (lifetime_points >= 0),
              lifetime_spend_minor INTEGER NOT NULL DEFAULT 0 CHECK (lifetime_spend_minor >= 0),
              last_visit_at        TEXT,
              status               TEXT NOT NULL DEFAULT 'active'
                                     CHECK (status IN ('active','blocked')),
              created_by           TEXT REFERENCES staff(id),
              created_at           TEXT NOT NULL,
              updated_at           TEXT NOT NULL
            ) STRICT`),
        db.prepare("CREATE INDEX IF NOT EXISTS loyalty_customers_phone_idx ON loyalty_customers(phone)"),
        db.prepare("CREATE INDEX IF NOT EXISTS loyalty_customers_name_idx ON loyalty_customers(name COLLATE NOCASE)"),
        db.prepare(`CREATE TABLE IF NOT EXISTS loyalty_ledger (
              id            TEXT PRIMARY KEY,
              customer_id   TEXT NOT NULL REFERENCES loyalty_customers(id) ON DELETE CASCADE,
              kind          TEXT NOT NULL CHECK (kind IN ('earn','redeem','adjust')),
              points        INTEGER NOT NULL CHECK (points <> 0),
              balance_after INTEGER NOT NULL CHECK (balance_after >= 0),
              value_minor   INTEGER NOT NULL DEFAULT 0 CHECK (value_minor >= 0),
              session_id    TEXT REFERENCES play_sessions(id),
              order_id      TEXT REFERENCES orders(id),
              receipt_id    TEXT REFERENCES receipts(id),
              note          TEXT,
              actor_id      TEXT REFERENCES staff(id),
              created_at    TEXT NOT NULL
            ) STRICT`),
        db.prepare("CREATE INDEX IF NOT EXISTS loyalty_ledger_customer_idx ON loyalty_ledger(customer_id, created_at)"),
        db.prepare(`CREATE UNIQUE INDEX IF NOT EXISTS loyalty_ledger_earn_uq
               ON loyalty_ledger(receipt_id) WHERE kind = 'earn' AND receipt_id IS NOT NULL`)
      ]);
      const settingsColumns = await db.prepare(`SELECT name FROM pragma_table_info('settings')`).all();
      const present = new Set((settingsColumns.results ?? []).map((row) => row.name));
      const settingsAdditions = [
        ["loyalty_enabled", "INTEGER NOT NULL DEFAULT 0"],
        ["loyalty_earn_rate_minor", "INTEGER NOT NULL DEFAULT 1000"],
        ["loyalty_earn_points", "INTEGER NOT NULL DEFAULT 1"],
        ["loyalty_point_value_minor", "INTEGER NOT NULL DEFAULT 50"],
        ["loyalty_min_redeem_points", "INTEGER NOT NULL DEFAULT 10"],
        ["loyalty_max_redeem_bp", "INTEGER NOT NULL DEFAULT 5000"]
      ];
      const settingsStatements = settingsAdditions.filter(([name]) => !present.has(name)).map(([name, type]) => db.prepare(`ALTER TABLE settings ADD COLUMN ${name} ${type}`));
      if (settingsStatements.length)
        await db.batch(settingsStatements);
      const receiptColumns = await db.prepare(`SELECT name FROM pragma_table_info('receipts')`).all();
      const receiptPresent = new Set((receiptColumns.results ?? []).map((row) => row.name));
      const receiptAdditions = [
        ["loyalty_customer_id", "TEXT REFERENCES loyalty_customers(id)"],
        ["loyalty_discount_minor", "INTEGER NOT NULL DEFAULT 0"],
        ["loyalty_points_earned", "INTEGER NOT NULL DEFAULT 0"],
        ["loyalty_points_redeemed", "INTEGER NOT NULL DEFAULT 0"]
      ];
      const receiptStatements = receiptAdditions.filter(([name]) => !receiptPresent.has(name)).map(([name, type]) => db.prepare(`ALTER TABLE receipts ADD COLUMN ${name} ${type}`));
      if (receiptStatements.length)
        await db.batch(receiptStatements);
    }
  },
  {
    version: "0007",
    apply: async (db) => {
      const stamped = await db.prepare(`SELECT COUNT(*) AS n FROM pragma_table_info('loyalty_customers')
            WHERE name = 'stamps'`).first();
      if (Number(stamped?.n ?? 0) === 0) {
        await db.batch([
          db.prepare("DROP TABLE IF EXISTS loyalty_ledger"),
          db.prepare("DROP TABLE IF EXISTS loyalty_customers_stamps"),
          db.prepare(`CREATE TABLE loyalty_customers_stamps (
                id                   TEXT PRIMARY KEY,
                card_code            TEXT NOT NULL UNIQUE,
                name                 TEXT NOT NULL,
                phone                TEXT,
                notes                TEXT,
                stamps               INTEGER NOT NULL DEFAULT 0 CHECK (stamps >= 0),
                rewards              INTEGER NOT NULL DEFAULT 0 CHECK (rewards >= 0),
                lifetime_stamps      INTEGER NOT NULL DEFAULT 0 CHECK (lifetime_stamps >= 0),
                lifetime_spend_minor INTEGER NOT NULL DEFAULT 0 CHECK (lifetime_spend_minor >= 0),
                last_visit_at        TEXT,
                status               TEXT NOT NULL DEFAULT 'active'
                                       CHECK (status IN ('active','blocked')),
                created_by           TEXT REFERENCES staff(id),
                created_at           TEXT NOT NULL,
                updated_at           TEXT NOT NULL
              ) STRICT`),
          db.prepare(`INSERT INTO loyalty_customers_stamps
                 (id, card_code, name, phone, notes, lifetime_spend_minor,
                  last_visit_at, status, created_by, created_at, updated_at)
               SELECT id, card_code, name, phone, notes, lifetime_spend_minor,
                      last_visit_at, status, created_by, created_at, updated_at
                 FROM loyalty_customers`),
          db.prepare("DROP TABLE IF EXISTS loyalty_customers"),
          db.prepare("ALTER TABLE loyalty_customers_stamps RENAME TO loyalty_customers"),
          db.prepare("CREATE INDEX IF NOT EXISTS loyalty_customers_phone_idx ON loyalty_customers(phone)"),
          db.prepare("CREATE INDEX IF NOT EXISTS loyalty_customers_name_idx ON loyalty_customers(name COLLATE NOCASE)"),
          db.prepare(`CREATE TABLE loyalty_ledger (
                id            TEXT PRIMARY KEY,
                customer_id   TEXT NOT NULL REFERENCES loyalty_customers(id) ON DELETE CASCADE,
                kind          TEXT NOT NULL CHECK (kind IN ('stamp','reward','redeem','adjust')),
                stamps_after  INTEGER NOT NULL CHECK (stamps_after >= 0),
                rewards_after INTEGER NOT NULL CHECK (rewards_after >= 0),
                value_minor   INTEGER NOT NULL DEFAULT 0 CHECK (value_minor >= 0),
                booking_id    TEXT REFERENCES bookings(id),
                session_id    TEXT REFERENCES play_sessions(id),
                order_id      TEXT REFERENCES orders(id),
                receipt_id    TEXT REFERENCES receipts(id),
                note          TEXT,
                actor_id      TEXT REFERENCES staff(id),
                created_at    TEXT NOT NULL
              ) STRICT`),
          db.prepare("CREATE INDEX IF NOT EXISTS loyalty_ledger_customer_idx ON loyalty_ledger(customer_id, created_at)"),
          db.prepare(`CREATE UNIQUE INDEX IF NOT EXISTS loyalty_ledger_stamp_uq
                 ON loyalty_ledger(booking_id) WHERE kind = 'stamp' AND booking_id IS NOT NULL`),
          db.prepare(`CREATE UNIQUE INDEX IF NOT EXISTS loyalty_ledger_redeem_uq
                 ON loyalty_ledger(receipt_id) WHERE kind = 'redeem' AND receipt_id IS NOT NULL`)
        ]);
      }
      const settingsColumns = await db.prepare(`SELECT name FROM pragma_table_info('settings')`).all();
      const settingsPresent = new Set((settingsColumns.results ?? []).map((row) => row.name));
      const settingsAdditions = [
        ["loyalty_stamp_goal", "INTEGER NOT NULL DEFAULT 80"],
        ["loyalty_stamp_trigger", "TEXT NOT NULL DEFAULT 'honored'"],
        ["loyalty_reward_kind", "TEXT NOT NULL DEFAULT 'percent'"],
        ["loyalty_reward_bp", "INTEGER NOT NULL DEFAULT 1000"],
        ["loyalty_reward_minor", "INTEGER NOT NULL DEFAULT 0"]
      ];
      const addSettings = settingsAdditions.filter(([name]) => !settingsPresent.has(name)).map(([name, type]) => db.prepare(`ALTER TABLE settings ADD COLUMN ${name} ${type}`));
      if (addSettings.length)
        await db.batch(addSettings);
      const legacySettings = [
        "loyalty_earn_rate_minor",
        "loyalty_earn_points",
        "loyalty_point_value_minor",
        "loyalty_min_redeem_points",
        "loyalty_max_redeem_bp"
      ].filter((name) => settingsPresent.has(name));
      for (const name of legacySettings)
        await db.prepare(`ALTER TABLE settings DROP COLUMN ${name}`).run();
      const receiptColumns = await db.prepare(`SELECT name FROM pragma_table_info('receipts')`).all();
      const receiptPresent = new Set((receiptColumns.results ?? []).map((row) => row.name));
      if (!receiptPresent.has("loyalty_reward_used"))
        await db.prepare("ALTER TABLE receipts ADD COLUMN loyalty_reward_used INTEGER NOT NULL DEFAULT 0").run();
      for (const name of ["loyalty_points_earned", "loyalty_points_redeemed"])
        if (receiptPresent.has(name))
          await db.prepare(`ALTER TABLE receipts DROP COLUMN ${name}`).run();
      const bookingColumns = await db.prepare(`SELECT name FROM pragma_table_info('bookings')`).all();
      const bookingPresent = new Set((bookingColumns.results ?? []).map((row) => row.name));
      if (!bookingPresent.has("loyalty_customer_id")) {
        await db.batch([
          db.prepare("ALTER TABLE bookings ADD COLUMN loyalty_customer_id TEXT REFERENCES loyalty_customers(id)"),
          db.prepare("CREATE INDEX IF NOT EXISTS bookings_loyalty_idx ON bookings(loyalty_customer_id)")
        ]);
      }
    }
  },
  {
    version: "0008",
    apply: async (db) => {
      const column = await db.prepare(`SELECT COUNT(*) AS n FROM pragma_table_info('play_sessions')
            WHERE name = 'loyalty_customer_id'`).first();
      if (Number(column?.n ?? 0) === 0)
        await db.prepare("ALTER TABLE play_sessions ADD COLUMN loyalty_customer_id TEXT REFERENCES loyalty_customers(id)").run();
      await db.prepare(`CREATE UNIQUE INDEX IF NOT EXISTS loyalty_ledger_stamp_session_uq
             ON loyalty_ledger(session_id) WHERE kind = 'stamp' AND session_id IS NOT NULL`).run();
    }
  }
];
schemaMigrations.push({
  version: "0009",
  apply: async (db) => {
    await db.batch([
      db.prepare(`CREATE TABLE IF NOT EXISTS queue_entries (
          id                   TEXT PRIMARY KEY,
          name                 TEXT NOT NULL,
          phone                TEXT,
          party_size           INTEGER NOT NULL DEFAULT 1 CHECK (party_size BETWEEN 1 AND 30),
          notes                TEXT,
          loyalty_customer_id  TEXT REFERENCES loyalty_customers(id),
          device_id            TEXT REFERENCES devices(id),
          status               TEXT NOT NULL DEFAULT 'waiting'
                                 CHECK (status IN ('waiting','seated')),
          session_id           TEXT REFERENCES play_sessions(id),
          created_by           TEXT NOT NULL REFERENCES staff(id),
          created_at           TEXT NOT NULL,
          updated_at           TEXT NOT NULL,
          seated_at            TEXT
        ) STRICT`),
      db.prepare("CREATE INDEX IF NOT EXISTS queue_entries_status_idx ON queue_entries(status, created_at)")
    ]);
  }
});
schemaMigrations.push({
  version: "0010",
  apply: async (db) => {
    const column = await db.prepare(`SELECT COUNT(*) AS n FROM pragma_table_info('play_sessions')
          WHERE name = 'customer_name'`).first();
    if (Number(column?.n ?? 0) > 0)
      return;
    await db.prepare("ALTER TABLE play_sessions ADD COLUMN customer_name TEXT").run();
  }
});
schemaMigrations.push({
  version: "0011",
  apply: async (db) => {
    const column = await db.prepare(`SELECT COUNT(*) AS n FROM pragma_table_info('loyalty_customers')
          WHERE name = 'name_key'`).first();
    if (Number(column?.n ?? 0) === 0)
      await db.prepare("ALTER TABLE loyalty_customers ADD COLUMN name_key TEXT").run();
    const cards = await db.prepare("SELECT id, name FROM loyalty_customers WHERE name_key IS NULL").all();
    const rows = cards.results ?? [];
    if (rows.length)
      await db.batch(rows.map((row) => db.prepare("UPDATE loyalty_customers SET name_key = ? WHERE id = ?").bind(nameKey(row.name), row.id)));
    await db.prepare("CREATE INDEX IF NOT EXISTS loyalty_customers_name_key_idx ON loyalty_customers(name_key, status)").run();
  }
});
schemaMigrations.push({
  version: "0012",
  apply: async (db) => {
    await db.prepare(`UPDATE settings SET loyalty_stamp_goal = loyalty_stamp_goal * 10
          WHERE id = 'default' AND loyalty_stamp_goal BETWEEN 1 AND 50`).run();
    await db.prepare("UPDATE loyalty_ledger SET stamps_after = stamps_after * 10").run();
    const cards = await db.prepare("SELECT id, stamps, rewards FROM loyalty_customers").all();
    const rows = cards.results ?? [];
    if (!rows.length)
      return;
    const now = new Date().toISOString();
    await db.batch(rows.flatMap((row) => [
      db.prepare(`INSERT INTO loyalty_ledger
               (id, customer_id, kind, stamps_after, rewards_after, value_minor, note, created_at)
             VALUES (?, ?, 'adjust', ?, ?, 0, ?, ?)`).bind(crypto.randomUUID(), row.id, Number(row.stamps) * 10, Number(row.rewards), "تحويل الأختام إلى نقاط ×١٠", now),
      db.prepare(`UPDATE loyalty_customers
                SET stamps = stamps * 10, lifetime_stamps = lifetime_stamps * 10
              WHERE id = ?`).bind(row.id)
    ]));
  }
});
schemaMigrations.push({
  version: "0013",
  apply: async (db) => {
    const columns = await db.prepare(`SELECT name FROM pragma_table_info('audit_log')`).all();
    const present = new Set((columns.results ?? []).map((row) => row.name));
    const additions = [
      ["undone_at", "TEXT"],
      ["undone_by", "TEXT"]
    ];
    for (const [name, type] of additions)
      if (!present.has(name))
        await db.prepare(`ALTER TABLE audit_log ADD COLUMN ${name} ${type}`).run();
  }
});
schemaMigrations.push({
  version: "0014",
  apply: async (db) => {
    const column = await db.prepare(`SELECT COUNT(*) AS n FROM pragma_table_info('queue_entries')
          WHERE name = 'device_id'`).first();
    if (Number(column?.n ?? 0) > 0)
      return;
    await db.prepare("ALTER TABLE queue_entries ADD COLUMN device_id TEXT REFERENCES devices(id)").run();
  }
});
schemaMigrations.push({
  version: "0015",
  apply: async (db) => {
    const column = await db.prepare(`SELECT COUNT(*) AS n FROM pragma_table_info('bookings')
          WHERE name = 'is_paid'`).first();
    if (Number(column?.n ?? 0) > 0)
      return;
    await db.prepare("ALTER TABLE bookings ADD COLUMN is_paid INTEGER NOT NULL DEFAULT 0").run();
  }
});
async function applyFinanceInventorySchema(db) {
  const columnsOf = async (table) => {
    const rows = await db.prepare(`SELECT name FROM pragma_table_info('${table}')`).all();
    return new Set((rows.results ?? []).map((row) => row.name));
  };
  const productColumns = await columnsOf("products");
  const productAdditions = [
    ["track_stock", "INTEGER NOT NULL DEFAULT 0"],
    ["stock_qty", "INTEGER NOT NULL DEFAULT 0"],
    ["avg_cost_micros", "INTEGER NOT NULL DEFAULT 0"],
    ["last_cost_micros", "INTEGER NOT NULL DEFAULT 0"],
    ["low_stock_level", "INTEGER NOT NULL DEFAULT 0"]
  ];
  const addProducts = productAdditions.filter(([name]) => !productColumns.has(name)).map(([name, type]) => db.prepare(`ALTER TABLE products ADD COLUMN ${name} ${type}`));
  if (addProducts.length)
    await db.batch(addProducts);
  const itemColumns = await columnsOf("order_items");
  const itemAdditions = [
    ["unit_cost_micros", "INTEGER NOT NULL DEFAULT 0"],
    ["cogs_minor", "INTEGER NOT NULL DEFAULT 0"],
    ["stock_taken", "INTEGER NOT NULL DEFAULT 0"]
  ];
  const addItems = itemAdditions.filter(([name]) => !itemColumns.has(name)).map(([name, type]) => db.prepare(`ALTER TABLE order_items ADD COLUMN ${name} ${type}`));
  if (addItems.length)
    await db.batch(addItems);
  await db.batch([
    db.prepare(`CREATE TABLE IF NOT EXISTS inventory_purchases (
          id                  TEXT PRIMARY KEY,
          product_id          TEXT NOT NULL REFERENCES products(id),
          supplier            TEXT,
          package_price_minor INTEGER NOT NULL CHECK (package_price_minor >= 0),
          units_per_package   INTEGER NOT NULL CHECK (units_per_package > 0),
          packages            INTEGER NOT NULL CHECK (packages > 0),
          total_units         INTEGER NOT NULL CHECK (total_units > 0),
          total_cost_minor    INTEGER NOT NULL CHECK (total_cost_minor >= 0),
          unit_cost_micros    INTEGER NOT NULL CHECK (unit_cost_micros >= 0),
          purchase_date       TEXT NOT NULL,
          expiration_date     TEXT,
          notes               TEXT,
          external_ref        TEXT,
          created_by          TEXT NOT NULL REFERENCES staff(id),
          created_at          TEXT NOT NULL,
          voided_at           TEXT,
          voided_by           TEXT REFERENCES staff(id),
          void_reason         TEXT
        ) STRICT`),
    db.prepare("CREATE INDEX IF NOT EXISTS inventory_purchases_product_idx ON inventory_purchases(product_id, purchase_date)"),
    db.prepare("CREATE INDEX IF NOT EXISTS inventory_purchases_date_idx ON inventory_purchases(purchase_date)"),
    db.prepare(`CREATE UNIQUE INDEX IF NOT EXISTS inventory_purchases_ref_uq
           ON inventory_purchases(external_ref) WHERE external_ref IS NOT NULL`),
    db.prepare(`CREATE TABLE IF NOT EXISTS inventory_movements (
          id                   TEXT PRIMARY KEY,
          product_id           TEXT NOT NULL REFERENCES products(id),
          kind                 TEXT NOT NULL CHECK (kind IN (
                                 'purchase','purchase_void','sale','void','cancel',
                                 'delete_receipt','restore','adjustment')),
          qty_delta            INTEGER NOT NULL,
          unit_cost_micros     INTEGER NOT NULL DEFAULT 0,
          value_delta_minor    INTEGER NOT NULL DEFAULT 0,
          qty_after            INTEGER NOT NULL CHECK (qty_after >= 0),
          stock_qty_before     INTEGER NOT NULL DEFAULT 0,
          avg_cost_before_micros INTEGER NOT NULL DEFAULT 0,
          avg_cost_after_micros  INTEGER NOT NULL DEFAULT 0,
          ref_type             TEXT,
          ref_id               TEXT,
          note                 TEXT,
          actor_id             TEXT REFERENCES staff(id),
          created_at           TEXT NOT NULL
        ) STRICT`),
    db.prepare("CREATE INDEX IF NOT EXISTS inventory_movements_product_idx ON inventory_movements(product_id, created_at)"),
    db.prepare("CREATE INDEX IF NOT EXISTS inventory_movements_kind_idx ON inventory_movements(kind, created_at)"),
    db.prepare(`CREATE UNIQUE INDEX IF NOT EXISTS inventory_movements_ref_uq
           ON inventory_movements(kind, ref_type, ref_id, product_id)
         WHERE ref_id IS NOT NULL`),
    db.prepare(`CREATE TABLE IF NOT EXISTS finance_expenses (
          id               TEXT PRIMARY KEY,
          title            TEXT NOT NULL,
          amount_minor     INTEGER NOT NULL CHECK (amount_minor > 0),
          category         TEXT NOT NULL,
          expense_date     TEXT NOT NULL,
          payment_method   TEXT NOT NULL,
          description      TEXT,
          attachment_key   TEXT,
          attachment_name  TEXT,
          attachment_type  TEXT,
          recorded_by      TEXT NOT NULL REFERENCES staff(id),
          created_at       TEXT NOT NULL,
          updated_at       TEXT NOT NULL,
          deleted_at       TEXT,
          deleted_by       TEXT REFERENCES staff(id)
        ) STRICT`),
    db.prepare("CREATE INDEX IF NOT EXISTS finance_expenses_date_idx ON finance_expenses(expense_date, category)"),
    db.prepare("CREATE INDEX IF NOT EXISTS finance_expenses_category_idx ON finance_expenses(category)")
  ]);
}
schemaMigrations.push({
  version: "0016",
  apply: applyFinanceInventorySchema
});
schemaMigrations.push({
  version: "0017",
  apply: applyFinanceInventorySchema
});
schemaMigrations.push({
  version: "0018",
  apply: async (db) => {
    await db.batch([
      db.prepare(`CREATE TABLE IF NOT EXISTS finance_manual_entries (
          id              TEXT PRIMARY KEY,
          entry_date      TEXT NOT NULL,
          description     TEXT NOT NULL,
          activity        TEXT NOT NULL CHECK (activity IN ('cafe','devices')),
          paid_minor      INTEGER NOT NULL CHECK (paid_minor > 0),
          received_minor  INTEGER NOT NULL CHECK (received_minor >= 0),
          recorded_by     TEXT NOT NULL REFERENCES staff(id),
          created_at      TEXT NOT NULL,
          deleted_at      TEXT,
          deleted_by      TEXT REFERENCES staff(id)
        ) STRICT`),
      db.prepare("CREATE INDEX IF NOT EXISTS finance_manual_entries_date_idx ON finance_manual_entries(entry_date, activity)")
    ]);
  }
});
var seedVersion = "0002";
function defaultSettingsStatement(now) {
  return `INSERT OR IGNORE INTO settings
    (id, cafe_name, currency, currency_symbol, currency_decimals, timezone,
     default_locale, max_session_minutes, tax_rate_bp, approval_threshold_minor, updated_at)
    VALUES ('default', 'Respawn PlayStation & Cafe', 'SYP', 'ل.س', 0,
     'Asia/Damascus', 'ar', 1440, 0, 500000, '${now}')`;
}
function seedStatements(now) {
  const tables = [
    ["Table 1", 1],
    ["Table 2", 2],
    ["Table 3", 3],
    ["Table 4", 4],
    ["Table 5", 5],
    ["Table 6", 6],
    ["Table 7", 7],
    ["Table 8", 8]
  ];
  const categories = [
    ["مشروبات", "Drinks", "cafe", 1],
    ["سناكس", "Snacks", "snack", 2],
    ["خدمات", "Services", "service", 3]
  ];
  const types = [
    ["PS5", "PlayStation 5", 1],
    ["PS4", "PlayStation 4", 2],
    ["VR", "VR headset", 3]
  ];
  const statements = [defaultSettingsStatement(now)];
  for (const [name, sort] of tables)
    statements.push(`INSERT OR IGNORE INTO cafe_tables
        (id, name, zone, seats, sort_order, created_at, updated_at)
        VALUES ('seed-table-${sort}', '${name}', 'main', 2, ${sort}, '${now}', '${now}')`);
  for (const [name, nameEn, kind, sort] of categories)
    statements.push(`INSERT OR IGNORE INTO product_categories
        (id, name, name_en, kind, sort_order, created_at, updated_at)
        VALUES ('seed-cat-${sort}', '${name}', '${nameEn}', '${kind}', ${sort}, '${now}', '${now}')`);
  for (const [code, name, sort] of types)
    statements.push(`INSERT OR IGNORE INTO device_types
        (id, code, name, hourly_rate_minor, min_minutes, sort_order, created_at, updated_at)
        VALUES ('seed-type-${code.toLowerCase()}', '${code}', '${name}', 0, 0, ${sort}, '${now}', '${now}')`);
  return statements;
}

// src/worker/db.ts
var ready = new WeakMap;
async function applyStatements(db, statements) {
  for (let i = 0;i < statements.length; i += 20) {
    const chunk = statements.slice(i, i + 20);
    await db.batch(chunk.map((sql) => db.prepare(sql)));
  }
}
async function tableNames(db) {
  const rows = await db.prepare(`SELECT name FROM sqlite_master
        WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf%'`).all();
  return (rows.results ?? []).map((row) => row.name);
}
async function tableColumns(db, table) {
  const rows = await db.prepare(`SELECT name, type, "notnull" AS required, dflt_value AS fallback
         FROM pragma_table_info('${table}')`).all();
  const columns = new Map;
  for (const row of rows.results ?? [])
    columns.set(row.name, {
      type: row.type ?? "TEXT",
      required: Number(row.required) === 1,
      fallback: row.fallback
    });
  return columns;
}
var columnCache = new WeakMap;
function tableColumnInfo(db, table) {
  let tables = columnCache.get(db);
  if (!tables) {
    tables = new Map;
    columnCache.set(db, tables);
  }
  let pending = tables.get(table);
  if (!pending) {
    pending = tableColumns(db, table);
    tables.set(table, pending);
  }
  return pending;
}
async function tableShape(db, table) {
  return new Set((await tableColumnInfo(db, table)).keys());
}
async function legacyInsert(db, table, columns, values, legacy) {
  const shape = await tableColumnInfo(db, table);
  const names = [...columns];
  const bound = [...values];
  for (const [name, value] of Object.entries(legacy)) {
    if (!shape.has(name))
      continue;
    names.push(name);
    bound.push(value);
  }
  for (const [name, column] of shape) {
    if (!column.required || column.fallback !== null)
      continue;
    const empty = /INT|REAL|NUM|DEC|BOOL/i.test(column.type) ? 0 : "";
    const at = names.indexOf(name);
    if (at === -1) {
      names.push(name);
      bound.push(empty);
    } else if (bound[at] === null || bound[at] === undefined) {
      bound[at] = empty;
    }
  }
  return db.prepare(`INSERT INTO ${table} (${names.join(", ")})
       VALUES (${names.map(() => "?").join(", ")})`).bind(...bound);
}
function isoStampSql(column) {
  return `CASE WHEN ${column} NOT GLOB '*[^0-9]*' AND length(${column}) >= 12
            THEN strftime('%Y-%m-%dT%H:%M:%fZ', CAST(${column} AS REAL) / 1000, 'unixepoch')
          WHEN ${column} NOT GLOB '*[^0-9]*' AND length(${column}) >= 9
            THEN strftime('%Y-%m-%dT%H:%M:%fZ', CAST(${column} AS REAL), 'unixepoch')
          ELSE ${column} END`;
}
async function auditStatement(db, entry) {
  const id = crypto.randomUUID();
  const columns = [
    "id",
    "actor_id",
    "actor_role",
    "action",
    "entity_type",
    "entity_id",
    "before_json",
    "after_json",
    "created_at"
  ];
  const values = [
    id,
    entry.actorId,
    entry.actorRole,
    entry.action,
    entry.entityType,
    entry.entityId,
    entry.before ? JSON.stringify(entry.before) : null,
    entry.after ? JSON.stringify(entry.after) : null,
    new Date().toISOString()
  ];
  const present = await tableShape(db, "audit_log");
  if (present.has("actor_name")) {
    columns.push("actor_name");
    values.push(entry.actorName);
  }
  if (present.has("entity")) {
    columns.push("entity");
    values.push(entry.entityType);
  }
  if (present.has("summary")) {
    columns.push("summary");
    values.push(entry.action);
  }
  const statement = db.prepare(`INSERT INTO audit_log (${columns.join(", ")})
       VALUES (${columns.map(() => "?").join(", ")})`).bind(...values);
  return { statement, id };
}
async function writeAudit(db, entry) {
  const { statement, id } = await auditStatement(db, entry);
  await statement.run();
  return id;
}
async function convergeTables(db) {
  for (const table of await tableNames(db)) {
    const create = createTableStatement(table, `${table}__converging`);
    if (!create)
      continue;
    const current = await tableColumns(db, table);
    await db.prepare(`DROP TABLE IF EXISTS "${table}__converging"`).run();
    try {
      await db.prepare(create).run();
    } catch (error) {
      console.error("schema converge: cannot read the current shape of", table, error);
      continue;
    }
    const expected = await db.prepare(`SELECT name, type, "notnull" AS required, dflt_value AS fallback
           FROM pragma_table_info('${table}__converging')`).all();
    const additions = (expected.results ?? []).filter((column) => !current.has(column.name)).map((column) => {
      const type = column.type || "TEXT";
      const required = Number(column.required) && column.fallback !== null ? " NOT NULL" : "";
      const fallback = column.fallback !== null ? ` DEFAULT ${column.fallback}` : "";
      return `ALTER TABLE "${table}" ADD COLUMN "${column.name}" ${type}${required}${fallback}`;
    });
    await db.prepare(`DROP TABLE IF EXISTS "${table}__converging"`).run();
    for (const sql of additions) {
      try {
        await db.prepare(sql).run();
      } catch (error) {
        console.error("schema converge: cannot add a column to", table, error);
      }
    }
  }
}
async function ensureSettingsRow(db) {
  const current = await db.prepare(`SELECT COUNT(*) AS n FROM settings WHERE id = 'default'`).first();
  if (Number(current?.n ?? 0) > 0)
    return;
  const columns = await db.prepare(`SELECT name, type, "notnull" AS required, dflt_value AS fallback
         FROM pragma_table_info('settings')`).all();
  const present = new Set((columns.results ?? []).map((column) => column.name));
  const saved = new Map;
  if (present.has("key") && present.has("value")) {
    const rows = await db.prepare(`SELECT "key", "value" FROM settings WHERE "key" IS NOT NULL`).all().catch(() => null);
    for (const row of rows?.results ?? [])
      saved.set(String(row.key), String(row.value));
    const business = saved.get("business_name");
    if (business !== undefined)
      saved.set("cafe_name", business);
  }
  const now = new Date().toISOString();
  const names = [];
  const values = [];
  for (const column of columns.results ?? []) {
    const key = column.name.toLowerCase();
    const type = (column.type || "TEXT").toUpperCase();
    if (key === "id") {
      names.push(`"${column.name}"`);
      values.push("default");
      continue;
    }
    const kept = saved.get(key);
    const required = Number(column.required) === 1 && column.fallback === null;
    if (kept === undefined && !required)
      continue;
    names.push(`"${column.name}"`);
    if (kept !== undefined)
      values.push(/INT|REAL|NUM|DEC/.test(type) ? Number(kept) || 0 : kept);
    else if (key === "cafe_name")
      values.push("Respawn PlayStation & Cafe");
    else if (key === "currency")
      values.push("SYP");
    else if (key === "currency_symbol")
      values.push("ل.س");
    else if (key === "timezone")
      values.push("Asia/Damascus");
    else if (key === "default_locale")
      values.push("ar");
    else if (key === "closing_time")
      values.push("04:00");
    else if (key === "receipt_number_prefix")
      values.push("RSP");
    else if (key.endsWith("_at"))
      values.push(now);
    else if (/INT|REAL|NUM|DEC/.test(type))
      values.push(0);
    else
      values.push("");
  }
  try {
    await db.prepare(`INSERT INTO settings (${names.join(", ")}) VALUES (${names.map(() => "?").join(", ")})`).bind(...values).run();
  } catch (error) {
    console.error("settings row: cannot be created", error);
  }
}
async function hasVersion(db, version) {
  const row = await db.prepare("SELECT version FROM _schema_migrations WHERE version = ?").bind(version).first();
  return Boolean(row);
}
var migrationKey = (version) => `schema-migration:${version}`;
async function applyMigrations(db) {
  for (const migration of schemaMigrations) {
    const key = migrationKey(migration.version);
    const legacy = [];
    for (const version of migration.legacyVersions ?? [])
      if (await hasVersion(db, version))
        legacy.push(version);
    if (await hasVersion(db, key)) {
      if (legacy.length)
        await db.batch(legacy.map((version) => db.prepare("DELETE FROM _schema_migrations WHERE version = ?").bind(version)));
      continue;
    }
    await migration.apply(db);
    const statements = [
      db.prepare("INSERT OR IGNORE INTO _schema_migrations (version, applied_at) VALUES (?, ?)").bind(key, new Date().toISOString()),
      ...legacy.map((version) => db.prepare("DELETE FROM _schema_migrations WHERE version = ?").bind(version))
    ];
    await db.batch(statements);
  }
}
var convergeKey = "schema-converge:0001";
var normalizeKey = "schema-normalize:0001";
async function normalizeRows(db) {
  await db.batch([
    db.prepare(`UPDATE staff SET status = 'active' WHERE status IS NULL OR status = ''`),
    db.prepare(`UPDATE staff SET failed_attempts = 0 WHERE failed_attempts IS NULL`),
    db.prepare(`UPDATE staff SET login_kind = 'email' WHERE login_kind IS NULL`),
    db.prepare(`UPDATE settings SET updated_at = ? WHERE updated_at IS NULL`).bind(new Date().toISOString())
  ]);
}
async function initialize(db) {
  await db.prepare("CREATE TABLE IF NOT EXISTS _schema_migrations (version TEXT PRIMARY KEY, applied_at TEXT NOT NULL) STRICT").run();
  if (!await hasVersion(db, convergeKey)) {
    await convergeTables(db);
    await db.prepare("INSERT OR IGNORE INTO _schema_migrations (version, applied_at) VALUES (?, ?)").bind(convergeKey, new Date().toISOString()).run();
  }
  if (!await hasVersion(db, schemaVersion)) {
    await applyStatements(db, schemaStatements);
    await db.prepare("INSERT OR IGNORE INTO _schema_migrations (version, applied_at) VALUES (?, ?)").bind(schemaVersion, new Date().toISOString()).run();
  }
  await applyMigrations(db);
  if (!await hasVersion(db, seedVersion)) {
    await applyStatements(db, seedStatements(new Date().toISOString()));
    await db.prepare("INSERT OR IGNORE INTO _schema_migrations (version, applied_at) VALUES (?, ?)").bind(seedVersion, new Date().toISOString()).run();
  }
  if (!await hasVersion(db, normalizeKey)) {
    await normalizeRows(db);
    await db.prepare("INSERT OR IGNORE INTO _schema_migrations (version, applied_at) VALUES (?, ?)").bind(normalizeKey, new Date().toISOString()).run();
  }
  await ensureSettingsRow(db);
}
var schemaAttempts = [0, 250, 750, 1500];
function ensureSchema(db) {
  let pending = ready.get(db);
  if (!pending) {
    pending = (async () => {
      let lastError;
      for (const wait of schemaAttempts) {
        if (wait)
          await new Promise((resolve) => setTimeout(resolve, wait));
        try {
          await initialize(db);
          return;
        } catch (error) {
          lastError = error;
          console.error("schema check attempt failed", error);
        }
      }
      throw lastError;
    })().catch((error) => {
      ready.delete(db);
      throw error;
    });
    ready.set(db, pending);
  }
  return pending;
}
async function getSettings(db) {
  return db.prepare("SELECT * FROM settings WHERE id = ?").bind("default").first();
}
var publicStaff = (row) => ({
  id: row.id,
  fullName: row.full_name,
  role: row.role,
  loginKind: row.login_kind,
  email: row.email,
  username: row.username
});
async function countRows(db) {
  const names = [
    "staff",
    "device_types",
    "devices",
    "cafe_tables",
    "product_categories",
    "products",
    "bookings",
    "play_sessions",
    "orders",
    "payments",
    "loyalty_customers"
  ];
  const out = {};
  const rows = await db.batch(names.map((name) => db.prepare(`SELECT COUNT(*) AS n FROM ${name}`)));
  rows.forEach((result, index) => {
    out[names[index]] = Number(result.results?.[0]?.n ?? 0);
  });
  return out;
}

// src/worker/context.ts
var fail = (c, status, code, message, details) => c.json({ error: { code, message, ...details ? { details } : {} } }, status);
var nowIso = () => new Date().toISOString();
async function audit(c, action, entityType, entityId, before, after) {
  const staff = c.get("staff");
  await writeAudit(c.env.DB, {
    actorId: staff.id,
    actorRole: staff.role,
    actorName: staff.full_name,
    action,
    entityType,
    entityId,
    before,
    after
  });
}
function canManage(staff) {
  return staff.role === "superadmin" || staff.role === "admin";
}

// src/worker/billing.ts
async function quoteSession(db, sessionId, settings, mode, manualMinutes, endAt) {
  const session = await db.prepare(`SELECT ps.id, ps.started_at, ps.table_rate_minor, ps.items_amount_minor,
              ps.discount_minor, ps.tax_minor, ps.paid_minor, ps.time_amount_minor,
              ct.name AS table_name
         FROM play_sessions ps
         LEFT JOIN cafe_tables ct ON ct.id = ps.table_id
        WHERE ps.id = ?`).bind(sessionId).first();
  if (!session)
    return null;
  const result = await db.prepare(`SELECT sd.id, sd.added_at, sd.hourly_rate_minor,
              d.label, t.code AS type_code, t.min_minutes
         FROM session_devices sd
         JOIN devices d ON d.id = sd.device_id
         JOIN device_types t ON t.id = d.device_type_id
        WHERE sd.session_id = ? AND sd.released_at IS NULL
        ORDER BY sd.added_at`).bind(sessionId).all();
  const maxMinutes = settings.max_session_minutes;
  const end = new Date(endAt).getTime();
  const rounding = settings.rounding_minutes;
  const floorMinutes = settings.minimum_charge_minutes;
  const liveDevices = result.results ?? [];
  const manualValue = mode === "manual" && liveDevices.length > 0 && Number.isFinite(manualMinutes) ? Math.round(manualMinutes) : null;
  const devices = liveDevices.map((row) => {
    const raw2 = Math.max(0, Math.floor((end - new Date(row.added_at).getTime()) / 60000));
    let minutes = manualValue !== null ? manualValue : rounding > 1 && raw2 > 0 ? Math.ceil(raw2 / rounding) * rounding : raw2;
    minutes = Math.max(minutes, floorMinutes, row.min_minutes);
    minutes = Math.min(minutes, maxMinutes);
    const amountMinor = Math.round(minutes * row.hourly_rate_minor / 60);
    return {
      id: row.id,
      label: row.label,
      typeCode: row.type_code,
      minutes,
      rateMinor: row.hourly_rate_minor,
      amountMinor
    };
  });
  const tableRateMinor = 0;
  const rawTable = Math.max(0, Math.floor((end - new Date(session.started_at).getTime()) / 60000));
  const elapsedMinutes = Math.min(rawTable, maxMinutes);
  let tableMinutes = manualValue !== null ? manualValue : rounding > 1 && rawTable > 0 ? Math.ceil(rawTable / rounding) * rounding : rawTable;
  tableMinutes = Math.min(Math.max(tableMinutes, floorMinutes), maxMinutes);
  const table = tableRateMinor > 0 ? {
    label: session.table_name ?? "طاولة",
    minutes: tableMinutes,
    rateMinor: tableRateMinor,
    amountMinor: Math.round(tableMinutes * tableRateMinor / 60)
  } : null;
  const devicesMinor = devices.reduce((total, device) => total + device.amountMinor, 0);
  const timeMinor = devicesMinor + (table?.amountMinor ?? 0);
  const billedMinutes = devices.reduce((max, device) => Math.max(max, device.minutes), table ? table.minutes : 0);
  const totalMinor = timeMinor + session.items_amount_minor - session.discount_minor + session.tax_minor;
  return {
    devices,
    table,
    billedMinutes,
    elapsedMinutes,
    timeMinor,
    itemsMinor: session.items_amount_minor,
    discountMinor: session.discount_minor,
    taxMinor: session.tax_minor,
    totalMinor,
    paidMinor: session.paid_minor,
    balanceMinor: totalMinor - session.paid_minor,
    maxMinutes
  };
}
function localDate(settings, at = new Date) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: settings.timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).format(at);
}
function shiftDate(date, days) {
  const at = new Date(`${date}T12:00:00Z`);
  at.setUTCDate(at.getUTCDate() + days);
  return at.toISOString().slice(0, 10);
}
async function nextReceiptNumber(db, settings, at = new Date) {
  const seqDate = localDate(settings, at);
  const row = await db.prepare("SELECT COALESCE(MAX(seq_no), 0) + 1 AS next FROM receipts WHERE seq_date = ?").bind(seqDate).first();
  const seqNo = Number(row?.next ?? 1);
  return {
    number: `${settings.receipt_number_prefix}-${seqDate.replaceAll("-", "")}-${String(seqNo).padStart(4, "0")}`,
    seqDate,
    seqNo
  };
}
var PAYMENT_METHODS = ["cash", "card", "ewallet", "transfer", "other"];
var isPaymentMethod = (value) => typeof value === "string" && PAYMENT_METHODS.includes(value);

// src/shared/points.ts
var POINTS_PER_SESSION = 10;
var POINTS_PER_EXTRA_HOUR = 1;
function sessionPoints(minutes) {
  const played = Number.isFinite(minutes) ? Math.max(0, Math.floor(minutes)) : 0;
  const extraHours = played > 60 ? Math.ceil((played - 60) / 60) : 0;
  return POINTS_PER_SESSION + extraHours * POINTS_PER_EXTRA_HOUR;
}

// src/worker/loyalty.ts
var loyaltyProgram = (settings) => ({
  enabled: Boolean(settings.loyalty_enabled),
  stampGoal: Math.max(1, Number(settings.loyalty_stamp_goal ?? 80)),
  pointsPerSession: POINTS_PER_SESSION,
  pointsPerExtraHour: POINTS_PER_EXTRA_HOUR,
  stampTrigger: settings.loyalty_stamp_trigger === "created" ? "created" : "honored",
  rewardKind: settings.loyalty_reward_kind === "fixed" ? "fixed" : "percent",
  rewardBp: Number(settings.loyalty_reward_bp ?? 0),
  rewardMinor: Number(settings.loyalty_reward_minor ?? 0)
});
var customerView = (row) => ({
  id: row.id,
  cardCode: row.card_code,
  name: row.name,
  phone: row.phone,
  notes: row.notes,
  stamps: Number(row.stamps ?? 0),
  rewards: Number(row.rewards ?? 0),
  lifetimeStamps: Number(row.lifetime_stamps ?? 0),
  lifetimeSpendMinor: Number(row.lifetime_spend_minor ?? 0),
  lastVisitAt: row.last_visit_at,
  status: row.status,
  createdAt: row.created_at
});
var CARD_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
function newCardCode() {
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  const chars = Array.from(bytes, (byte) => CARD_ALPHABET[byte % CARD_ALPHABET.length]);
  return `LY-${chars.slice(0, 4).join("")}-${chars.slice(4).join("")}`;
}
var normalizeCard = (value) => typeof value === "string" ? value.trim().toUpperCase() : "";
async function cardsByName(db, name) {
  const key = nameKey(name);
  if (key.length < 2)
    return [];
  const rows = await db.prepare(`SELECT * FROM loyalty_customers
        WHERE name_key = ?
        ORDER BY created_at
        LIMIT 2`).bind(key).all();
  return rows.results ?? [];
}
async function customerByName(db, name) {
  const matches = await cardsByName(db, name);
  return matches.length === 1 && matches[0].status === "active" ? matches[0] : null;
}
async function findOrCreateCard(db, input) {
  const name = input.name.trim().slice(0, 60);
  const key = nameKey(name);
  if (key.length < 2)
    return { card: null, created: false };
  const known = await cardsByName(db, name);
  if (known.length)
    return {
      card: known.length === 1 && known[0].status === "active" ? known[0] : null,
      created: false
    };
  const id = crypto.randomUUID();
  const now = nowIso();
  for (let attempt = 0;attempt < 5; attempt += 1) {
    try {
      await db.prepare(`INSERT INTO loyalty_customers
             (id, card_code, name, name_key, phone, notes, stamps, rewards,
              lifetime_stamps, lifetime_spend_minor, status, created_by,
              created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, NULL, 0, 0, 0, 0, 'active', ?, ?, ?)`).bind(id, newCardCode(), name, key, input.phone ?? null, input.createdBy ?? null, now, now).run();
    } catch {
      continue;
    }
    const after = await cardsByName(db, name);
    if (after.length === 1 && after[0].id === id)
      return { card: after[0], created: true };
    await db.prepare("DELETE FROM loyalty_customers WHERE id = ?").bind(id).run();
    return { card: null, created: false };
  }
  return { card: null, created: false };
}
var loadCustomerByCode = (db, code) => db.prepare("SELECT * FROM loyalty_customers WHERE UPPER(card_code) = ?").bind(normalizeCard(code)).first();
function rewardDiscount(program, eligibleMinor) {
  const eligible = Math.max(0, Math.floor(eligibleMinor));
  if (eligible === 0)
    return 0;
  const raw2 = program.rewardKind === "fixed" ? Math.max(0, Math.floor(program.rewardMinor)) : Math.max(0, Math.floor(eligible * Math.max(0, program.rewardBp) / 1e4));
  return Math.min(raw2, eligible);
}
function planReward(program, card, eligibleMinor) {
  const stamps = Math.max(0, Math.floor(card.stamps));
  const rewards = Math.max(0, Math.floor(card.rewards));
  const discount = rewardDiscount(program, eligibleMinor);
  const base = { stamps, goal: program.stampGoal, rewards, discountMinor: 0, available: false };
  if (rewards <= 0)
    return { ...base, reason: "no_reward" };
  if (discount <= 0)
    return { ...base, reason: "small_ticket" };
  return { ...base, discountMinor: discount, available: true, reason: null };
}
function planPoints(program, minutes, stamps, rewards) {
  const goal = Math.max(1, program.stampGoal);
  const stampsBefore = Math.max(0, Math.floor(stamps));
  const rewardsBefore = Math.max(0, Math.floor(rewards));
  const pointsAwarded = sessionPoints(minutes);
  let balance = stampsBefore + pointsAwarded;
  let rewardsAfter = rewardsBefore;
  let completed = false;
  while (balance >= goal) {
    balance -= goal;
    rewardsAfter += 1;
    completed = true;
  }
  return {
    pointsAwarded,
    stampsBefore,
    rewardsBefore,
    stampsAfter: balance,
    rewardsAfter,
    completed
  };
}
async function applyReward(db, settings, input) {
  const code = normalizeCard(input.code);
  if (!code)
    return { ok: true, ticket: null };
  const program = loyaltyProgram(settings);
  if (!program.enabled)
    return {
      ok: false,
      error: { code: "loyalty_disabled", message: "The loyalty program is not enabled." }
    };
  const customer = await loadCustomerByCode(db, code);
  if (!customer)
    return {
      ok: false,
      error: { code: "loyalty_card", message: "No loyalty card matches that code." }
    };
  if (customer.status !== "active")
    return {
      ok: false,
      error: { code: "loyalty_blocked", message: "This loyalty card is blocked." }
    };
  const plan = planReward(program, { stamps: Number(customer.stamps ?? 0), rewards: Number(customer.rewards ?? 0) }, input.eligibleMinor);
  const redeemed = input.useReward !== false && plan.available;
  const discountMinor = redeemed ? plan.discountMinor : 0;
  return {
    ok: true,
    ticket: {
      customerId: customer.id,
      cardCode: customer.card_code,
      customerName: customer.name,
      rewardUsed: redeemed ? 1 : 0,
      discountMinor,
      stamps: plan.stamps,
      goal: plan.goal,
      rewardsAfter: redeemed ? plan.rewards - 1 : plan.rewards,
      spendMinor: Math.max(0, Math.floor(input.eligibleMinor) - discountMinor)
    }
  };
}
function loyaltyStatements(db, ticket, receiptId, at, refs = {}) {
  const statements = [];
  if (ticket.rewardUsed === 1)
    statements.push(db.prepare(`INSERT INTO loyalty_ledger
             (id, customer_id, kind, stamps_after, rewards_after, value_minor,
              session_id, order_id, receipt_id, note, actor_id, created_at)
           VALUES (?, ?, 'redeem', ?, ?, ?, ?, ?, ?, ?, ?, ?)`).bind(crypto.randomUUID(), ticket.customerId, ticket.stamps, ticket.rewardsAfter, ticket.discountMinor, refs.sessionId ?? null, refs.orderId ?? null, receiptId, `Used a card reward on receipt ${receiptId}`, null, at));
  statements.push(db.prepare(`UPDATE loyalty_customers
            SET rewards = rewards - ?, lifetime_spend_minor = lifetime_spend_minor + ?,
                last_visit_at = ?, updated_at = ?
          WHERE id = ?`).bind(ticket.rewardUsed, ticket.spendMinor, at, at, ticket.customerId));
  return statements;
}
function stampStatements(db, input) {
  const insert = db.prepare(`INSERT INTO loyalty_ledger
       (id, customer_id, kind, stamps_after, rewards_after, value_minor,
        booking_id, session_id, note, actor_id, created_at)
     VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?)`);
  const statements = [
    insert.bind(crypto.randomUUID(), input.customerId, "stamp", input.plan.stampsAfter, input.plan.rewardsAfter, input.bookingId ?? null, input.sessionId ?? null, input.note ?? "Visit points", null, input.at)
  ];
  if (input.plan.completed)
    statements.push(insert.bind(crypto.randomUUID(), input.customerId, "reward", 0, input.plan.rewardsAfter, null, null, `Card filled at ${input.goal} stamps`, null, input.at));
  statements.push(db.prepare(`UPDATE loyalty_customers
            SET stamps = ?, rewards = rewards + ?,
                lifetime_stamps = lifetime_stamps + ?,
                last_visit_at = ?, updated_at = ?
          WHERE id = ?`).bind(input.plan.stampsAfter, input.plan.completed ? 1 : 0, input.plan.pointsAwarded, input.at, input.at, input.customerId));
  return statements;
}
var MAX_MINOR = 1e8;
var trim = (value, max) => typeof value === "string" ? value.trim().slice(0, max) : "";
var phoneKey = (value) => value.replace(/[^\d+]/g, "");
function registerLoyalty(app) {
  app.get("/api/loyalty/status", async (c) => {
    const settings = await getSettings(c.env.DB);
    if (!settings)
      return fail(c, 503, "settings", "Settings are missing.");
    return c.json({ program: loyaltyProgram(settings) });
  });
  app.get("/api/loyalty", async (c) => {
    const settings = await getSettings(c.env.DB);
    if (!settings)
      return fail(c, 503, "settings", "Settings are missing.");
    const query = (c.req.query("q") ?? "").trim();
    const like = `%${query.replace(/[%_]/g, "")}%`;
    const nameLike = `%${nameKey(query).replace(/[%_]/g, "")}%`;
    const rows = await c.env.DB.prepare(`SELECT * FROM loyalty_customers
        WHERE ? = '' OR name LIKE ? OR phone LIKE ? OR card_code LIKE ?
           OR name_key LIKE ?
        ORDER BY stamps DESC, lifetime_stamps DESC,
                 last_visit_at DESC NULLS LAST, created_at DESC
        LIMIT 60`).bind(query, like, like, like, nameLike).all();
    const totals = await c.env.DB.prepare(`SELECT COUNT(*) AS cards,
              COALESCE(SUM(CASE WHEN status = 'active' THEN 1 ELSE 0 END), 0) AS active,
              COALESCE(SUM(stamps), 0) AS stamps,
              COALESCE(SUM(rewards), 0) AS rewards
         FROM loyalty_customers`).first();
    return c.json({
      program: loyaltyProgram(settings),
      customers: (rows.results ?? []).map(customerView),
      counts: {
        cards: Number(totals?.cards ?? 0),
        active: Number(totals?.active ?? 0),
        stampsCurrent: Number(totals?.stamps ?? 0),
        rewardsOutstanding: Number(totals?.rewards ?? 0)
      },
      canAdjust: canManage(c.get("staff")),
      currency: { symbol: settings.currency_symbol, decimals: settings.currency_decimals }
    });
  });
  app.get("/api/loyalty/customers/:id", async (c) => {
    const row = await c.env.DB.prepare("SELECT * FROM loyalty_customers WHERE id = ?").bind(c.req.param("id")).first();
    if (!row)
      return fail(c, 404, "loyalty_card", "Loyalty card not found.");
    const ledger = await c.env.DB.prepare(`SELECT l.id, l.kind, l.stamps_after, l.rewards_after, l.value_minor, l.note,
              l.created_at, l.receipt_id, l.session_id, l.order_id, l.booking_id,
              b.code AS booking_code, r.number AS receipt_number,
              s.full_name AS actor_name
         FROM loyalty_ledger l
         LEFT JOIN staff s ON s.id = l.actor_id
         LEFT JOIN receipts r ON r.id = l.receipt_id
         LEFT JOIN bookings b ON b.id = l.booking_id
        WHERE l.customer_id = ?
        ORDER BY l.created_at DESC
        LIMIT 80`).bind(row.id).all();
    const settings = await getSettings(c.env.DB);
    return c.json({
      customer: customerView(row),
      program: settings ? loyaltyProgram(settings) : null,
      ledger: (ledger.results ?? []).map((entry) => ({
        id: entry.id,
        kind: entry.kind,
        stampsAfter: Number(entry.stamps_after),
        rewardsAfter: Number(entry.rewards_after),
        valueMinor: Number(entry.value_minor),
        note: entry.note,
        createdAt: entry.created_at,
        receiptId: entry.receipt_id,
        receiptNumber: entry.receipt_number,
        sessionId: entry.session_id,
        orderId: entry.order_id,
        bookingId: entry.booking_id,
        bookingCode: entry.booking_code,
        actorName: entry.actor_name
      })),
      canAdjust: canManage(c.get("staff")),
      currency: settings ? { symbol: settings.currency_symbol, decimals: settings.currency_decimals } : { symbol: "", decimals: 0 }
    });
  });
  app.post("/api/loyalty/customers", async (c) => {
    if (!canManage(c.get("staff")))
      return fail(c, 403, "role", "Only an admin can issue a loyalty card.");
    const settings = await getSettings(c.env.DB);
    if (!settings)
      return fail(c, 503, "settings", "Settings are missing.");
    if (!settings.loyalty_enabled)
      return fail(c, 409, "loyalty_disabled", "Enable the loyalty program first.");
    const body = await c.req.json().catch(() => null);
    const name = trim(body?.name, 60);
    const phone = phoneKey(trim(body?.phone, 24)) || null;
    const notes = trim(body?.notes, 200) || null;
    if (name.length < 2)
      return fail(c, 400, "name", "Enter the customer name.");
    if (phone && (phone.length < 6 || phone.length > 20))
      return fail(c, 400, "phone", "Enter a valid phone number.");
    if (phone) {
      const existing = await c.env.DB.prepare("SELECT id, card_code FROM loyalty_customers WHERE phone = ?").bind(phone).first();
      if (existing)
        return fail(c, 409, "phone_taken", `That phone already has card ${existing.card_code}.`);
    }
    let cardCode = newCardCode();
    for (let attempt = 0;attempt < 5; attempt += 1) {
      const clash = await c.env.DB.prepare("SELECT 1 AS n FROM loyalty_customers WHERE card_code = ?").bind(cardCode).first();
      if (!clash)
        break;
      cardCode = newCardCode();
    }
    const id = crypto.randomUUID();
    const now = nowIso();
    try {
      await c.env.DB.prepare(`INSERT INTO loyalty_customers
           (id, card_code, name, name_key, phone, notes, stamps, rewards, lifetime_stamps,
            lifetime_spend_minor, status, created_by, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, 0, 0, 0, 0, 'active', ?, ?, ?)`).bind(id, cardCode, name, nameKey(name), phone, notes, c.get("staff").id, now, now).run();
    } catch {
      return fail(c, 409, "card_taken", "Could not issue a unique card code; try again.");
    }
    await audit(c, "loyalty.card_new", "loyalty_customers", id, null, {
      cardCode,
      name,
      phone
    });
    const row = await c.env.DB.prepare("SELECT * FROM loyalty_customers WHERE id = ?").bind(id).first();
    return c.json({ customer: row ? customerView(row) : null }, 201);
  });
  app.patch("/api/loyalty/customers/:id", async (c) => {
    if (!canManage(c.get("staff")))
      return fail(c, 403, "role", "Only an admin can edit a loyalty card.");
    const id = c.req.param("id");
    const before = await c.env.DB.prepare("SELECT * FROM loyalty_customers WHERE id = ?").bind(id).first();
    if (!before)
      return fail(c, 404, "loyalty_card", "Loyalty card not found.");
    const body = await c.req.json().catch(() => null);
    const name = body?.name === undefined ? before.name : trim(body.name, 60);
    const phone = body?.phone === undefined ? before.phone : phoneKey(trim(body.phone, 24)) || null;
    const notes = body?.notes === undefined ? before.notes : trim(body.notes, 200) || null;
    const status = body?.status === undefined ? before.status : body.status === "blocked" ? "blocked" : "active";
    if (name.length < 2)
      return fail(c, 400, "name", "Enter the customer name.");
    if (phone && (phone.length < 6 || phone.length > 20))
      return fail(c, 400, "phone", "Enter a valid phone number.");
    if (phone) {
      const clash = await c.env.DB.prepare("SELECT id FROM loyalty_customers WHERE phone = ? AND id <> ?").bind(phone, id).first();
      if (clash)
        return fail(c, 409, "phone_taken", "Another card already uses that phone.");
    }
    const now = nowIso();
    await c.env.DB.prepare(`UPDATE loyalty_customers SET name = ?, name_key = ?, phone = ?, notes = ?, status = ?, updated_at = ?
        WHERE id = ?`).bind(name, nameKey(name), phone, notes, status, now, id).run();
    await audit(c, "loyalty.card_update", "loyalty_customers", id, customerView(before), {
      name,
      phone,
      notes,
      status
    });
    const row = await c.env.DB.prepare("SELECT * FROM loyalty_customers WHERE id = ?").bind(id).first();
    return c.json({ customer: row ? customerView(row) : null });
  });
  app.post("/api/loyalty/customers/:id/adjust", async (c) => {
    if (!canManage(c.get("staff")))
      return fail(c, 403, "role", "Only an admin can adjust a loyalty card.");
    const id = c.req.param("id");
    const customer = await c.env.DB.prepare("SELECT * FROM loyalty_customers WHERE id = ?").bind(id).first();
    if (!customer)
      return fail(c, 404, "loyalty_card", "Loyalty card not found.");
    const body = await c.req.json().catch(() => null);
    const stamps = Number(body?.stamps ?? 0);
    const rewards = Number(body?.rewards ?? 0);
    const note = trim(body?.note, 160);
    if (!Number.isInteger(stamps) || !Number.isInteger(rewards) || stamps === 0 && rewards === 0 || Math.abs(stamps) > 1000 || Math.abs(rewards) > 100)
      return fail(c, 400, "loyalty_stamps", "Enter a whole, non-zero change of stamps or rewards.");
    if (note.length < 3)
      return fail(c, 400, "loyalty_note", "Write why the card changed.");
    const stampsAfter = Number(customer.stamps ?? 0) + stamps;
    const rewardsAfter = Number(customer.rewards ?? 0) + rewards;
    if (stampsAfter < 0 || rewardsAfter < 0)
      return fail(c, 409, "loyalty_balance", "The card does not hold that much.");
    const now = nowIso();
    const ledgerId = crypto.randomUUID();
    await c.env.DB.batch([
      c.env.DB.prepare(`INSERT INTO loyalty_ledger
           (id, customer_id, kind, stamps_after, rewards_after, value_minor,
            note, actor_id, created_at)
         VALUES (?, ?, 'adjust', ?, ?, 0, ?, ?, ?)`).bind(ledgerId, id, stampsAfter, rewardsAfter, note, c.get("staff").id, now),
      c.env.DB.prepare(`UPDATE loyalty_customers
            SET stamps = ?, rewards = ?,
                lifetime_stamps = lifetime_stamps + ?,
                updated_at = ?
          WHERE id = ?`).bind(stampsAfter, rewardsAfter, stamps > 0 ? stamps : 0, now, id)
    ]);
    await audit(c, "loyalty.adjust", "loyalty_customers", id, { stamps: Number(customer.stamps ?? 0), rewards: Number(customer.rewards ?? 0) }, { stamps: stampsAfter, rewards: rewardsAfter, stamped: stamps, rewarded: rewards, note, ledgerId });
    return c.json({ stamps: stampsAfter, rewards: rewardsAfter });
  });
  app.post("/api/loyalty/quote", async (c) => {
    const settings = await getSettings(c.env.DB);
    if (!settings)
      return fail(c, 503, "settings", "Settings are missing.");
    const program = loyaltyProgram(settings);
    const body = await c.req.json().catch(() => null);
    const code = normalizeCard(body?.code);
    const eligibleMinor = Number(body?.eligibleMinor);
    if (!code)
      return fail(c, 400, "loyalty_card", "Enter the card code.");
    if (!Number.isInteger(eligibleMinor) || eligibleMinor < 0 || eligibleMinor > MAX_MINOR)
      return fail(c, 400, "amount", "Enter a valid ticket amount.");
    const customer = await loadCustomerByCode(c.env.DB, code);
    if (!customer)
      return fail(c, 404, "loyalty_card", "No loyalty card matches that code.");
    if (customer.status !== "active")
      return fail(c, 409, "loyalty_blocked", "This loyalty card is blocked.");
    if (!program.enabled)
      return fail(c, 409, "loyalty_disabled", "The loyalty program is not enabled.");
    const reward = planReward(program, { stamps: Number(customer.stamps ?? 0), rewards: Number(customer.rewards ?? 0) }, eligibleMinor);
    return c.json({
      customer: { cardCode: customer.card_code, name: customer.name },
      reward: {
        stamps: reward.stamps,
        goal: reward.goal,
        rewards: reward.rewards,
        discountMinor: reward.discountMinor,
        available: reward.available,
        reason: reward.reason
      }
    });
  });
  app.patch("/api/loyalty/settings", async (c) => {
    if (c.get("staff").role !== "superadmin")
      return fail(c, 403, "role", "Only the owner can change the loyalty program.");
    const settings = await getSettings(c.env.DB);
    if (!settings)
      return fail(c, 503, "settings", "Settings are missing.");
    const body = await c.req.json().catch(() => null);
    const enabled = body?.enabled === undefined ? Boolean(settings.loyalty_enabled) : Boolean(body.enabled);
    const stampGoal = Number(body?.stampGoal ?? settings.loyalty_stamp_goal);
    const stampTrigger = body?.stampTrigger ?? settings.loyalty_stamp_trigger;
    const rewardKind = body?.rewardKind ?? settings.loyalty_reward_kind;
    const rewardBp = Number(body?.rewardBp ?? settings.loyalty_reward_bp);
    const rewardMinor = Number(body?.rewardMinor ?? settings.loyalty_reward_minor);
    if (!Number.isInteger(stampGoal) || stampGoal < 1 || stampGoal > 1000)
      return fail(c, 400, "loyalty_goal", "Points per card must be 1 to 1000.");
    if (stampTrigger !== "honored" && stampTrigger !== "created")
      return fail(c, 400, "loyalty_trigger", "Pick when a booking stamps the card.");
    if (rewardKind !== "percent" && rewardKind !== "fixed")
      return fail(c, 400, "loyalty_kind", "Pick a percentage or a fixed reward.");
    if (!Number.isInteger(rewardBp) || rewardBp < 1 || rewardBp > 1e4)
      return fail(c, 400, "loyalty_reward", "The reward percentage must be 1% to 100%.");
    if (!Number.isInteger(rewardMinor) || rewardMinor < 0 || rewardMinor > MAX_MINOR || rewardKind === "fixed" && rewardMinor < 1)
      return fail(c, 400, "loyalty_value", "Enter the reward amount.");
    const before = loyaltyProgram(settings);
    const now = nowIso();
    await c.env.DB.prepare(`UPDATE settings SET
         loyalty_enabled = ?, loyalty_stamp_goal = ?, loyalty_stamp_trigger = ?,
         loyalty_reward_kind = ?, loyalty_reward_bp = ?, loyalty_reward_minor = ?,
         updated_by = ?, updated_at = ?
       WHERE id = 'default'`).bind(enabled ? 1 : 0, stampGoal, stampTrigger, rewardKind, rewardBp, rewardMinor, c.get("staff").id, now).run();
    const after = {
      enabled,
      stampGoal,
      pointsPerSession: POINTS_PER_SESSION,
      pointsPerExtraHour: POINTS_PER_EXTRA_HOUR,
      stampTrigger,
      rewardKind,
      rewardBp,
      rewardMinor
    };
    await audit(c, "loyalty.settings", "settings", "default", before, after);
    return c.json({ program: after });
  });
}

// src/worker/bookings.ts
var LIVE_STATUSES = ["pending", "confirmed", "seated"];
var SOURCES = ["walk_in", "phone", "online"];
var FLOW = {
  confirm: ["pending"],
  seat: ["pending", "confirmed"],
  complete: ["seated"],
  no_show: ["pending", "confirmed"],
  cancel: ["pending", "confirmed", "seated"]
};
var TARGET = {
  confirm: "confirmed",
  seat: "seated",
  complete: "completed",
  no_show: "no_show",
  cancel: "cancelled"
};
var EXPIRE_AFTER_MS = 3 * 3600000;
async function purgeExpiredBookings(db) {
  const cutoff = new Date(Date.now() - EXPIRE_AFTER_MS).toISOString();
  const stale = await db.prepare(`SELECT id FROM bookings
        WHERE status IN ('pending','confirmed') AND ends_at < ?`).bind(cutoff).all();
  const ids = (stale.results ?? []).map((row) => row.id);
  if (!ids.length)
    return 0;
  const marks = ids.map(() => "?").join(",");
  await db.batch([
    db.prepare(`DELETE FROM booking_devices WHERE booking_id IN (${marks})`).bind(...ids),
    db.prepare(`DELETE FROM payments WHERE booking_id IN (${marks})`).bind(...ids),
    db.prepare(`DELETE FROM bookings WHERE id IN (${marks})`).bind(...ids)
  ]);
  return ids.length;
}
var baseSelect = `
  SELECT b.id, b.code, b.customer_name, b.customer_phone, b.table_id, b.starts_at, b.ends_at,
         b.status, b.source, b.expected_guests, b.notes, b.is_paid, b.created_by, b.created_at,
         b.cancelled_at, b.cancel_reason, b.loyalty_customer_id,
         ct.name AS table_name, s.full_name AS created_by_name,
         lc.card_code AS loyalty_card_code, lc.name AS loyalty_customer_name,
         (SELECT GROUP_CONCAT(d.label, '، ')
            FROM booking_devices bd JOIN devices d ON d.id = bd.device_id
           WHERE bd.booking_id = b.id) AS device_labels,
         (SELECT GROUP_CONCAT(bd.device_id, ',')
            FROM booking_devices bd
           WHERE bd.booking_id = b.id) AS device_ids,
         (SELECT COUNT(*) FROM booking_devices bd WHERE bd.booking_id = b.id) AS devices_count
    FROM bookings b
    LEFT JOIN cafe_tables ct ON ct.id = b.table_id
    LEFT JOIN loyalty_customers lc ON lc.id = b.loyalty_customer_id
    JOIN staff s ON s.id = b.created_by`;
var bookingView = (row, now) => ({
  id: row.id,
  code: row.code,
  customerName: row.customer_name,
  customerPhone: row.customer_phone,
  tableId: row.table_id,
  tableName: row.table_name,
  startsAt: row.starts_at,
  endsAt: row.ends_at,
  status: row.status,
  source: row.source,
  expectedGuests: row.expected_guests,
  notes: row.notes,
  isPaid: Boolean(row.is_paid),
  devices: row.device_labels ? row.device_labels.split("، ") : [],
  deviceIds: row.device_ids ? row.device_ids.split(",") : [],
  devicesCount: Number(row.devices_count ?? 0),
  loyaltyCard: row.loyalty_customer_id ? {
    customerId: row.loyalty_customer_id,
    cardCode: row.loyalty_card_code ?? "",
    customerName: row.loyalty_customer_name ?? ""
  } : null,
  createdBy: row.created_by_name,
  createdAt: row.created_at,
  cancelledReason: row.cancel_reason,
  isNow: LIVE_STATUSES.includes(row.status) && new Date(row.starts_at).getTime() <= now && new Date(row.ends_at).getTime() > now
});
function zoneOffsetMs(timeZone, at) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hour12: false,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit"
  }).formatToParts(at);
  const get = (type) => Number(parts.find((part) => part.type === type)?.value ?? 0);
  const asUtc = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour") % 24, get("minute"), get("second"));
  return asUtc - Math.floor(at.getTime() / 1000) * 1000;
}
function dayStart(settings, date) {
  const [year, month, day] = date.split("-").map(Number);
  const guess = Date.UTC(year, month - 1, day);
  const offset = zoneOffsetMs(settings.timezone, new Date(guess));
  return new Date(guess - offset);
}
function isDate(value) {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`));
}
async function nextCode(db, settings) {
  const date = localDate(settings);
  const prefix = `BK-${date.replaceAll("-", "")}-`;
  const row = await db.prepare(`SELECT COALESCE(MAX(CAST(REPLACE(code, ?, '') AS INTEGER)), 0) + 1 AS next
         FROM bookings WHERE code LIKE ?`).bind(prefix, `${prefix}%`).first();
  return `${prefix}${String(Number(row?.next ?? 1)).padStart(4, "0")}`;
}
async function chosenDevices(db, ids) {
  if (!ids.length)
    return [];
  const result = await db.prepare(`SELECT d.id, d.label, d.status, t.hourly_rate_minor, ctd.table_id
         FROM devices d
         JOIN device_types t ON t.id = d.device_type_id
         LEFT JOIN cafe_table_devices ctd ON ctd.device_id = d.id
        WHERE d.deleted_at IS NULL AND d.id IN (${ids.map(() => "?").join(",")})`).bind(...ids).all();
  return result.results ?? [];
}
function tableOf(devices) {
  const ids = new Set(devices.map((device) => device.table_id).filter(Boolean));
  return ids.size === 1 ? [...ids][0] : null;
}
function outOfService(devices, ids) {
  const byId = new Map(devices.map((device) => [device.id, device]));
  for (const id of ids) {
    const device = byId.get(id);
    if (!device)
      return "Device";
    if (device.status !== "available")
      return device.label;
  }
  return null;
}
async function conflict(db, deviceIds, startsAt, endsAt, excludeId) {
  if (!deviceIds.length)
    return null;
  const binds = [endsAt, startsAt, ...deviceIds];
  if (excludeId)
    binds.push(excludeId);
  const row = await db.prepare(`SELECT b.code, b.starts_at, b.ends_at, COALESCE(d.label, '') AS device_label
         FROM bookings b
         JOIN booking_devices bd ON bd.booking_id = b.id
         LEFT JOIN devices d ON d.id = bd.device_id
        WHERE b.status IN ('pending','confirmed')
          AND b.starts_at < ? AND b.ends_at > ?
          AND bd.device_id IN (${deviceIds.map(() => "?").join(",")})
          ${excludeId ? "AND b.id <> ?" : ""}
        LIMIT 1`).bind(...binds).first();
  return row ? {
    code: row.code,
    device: row.device_label,
    startsAt: row.starts_at,
    endsAt: row.ends_at
  } : null;
}
async function liveBookingsByTable(db, fromIso, limitPerTable = 3) {
  const rows = await db.prepare(`${baseSelect}
        WHERE b.status IN ('pending','confirmed') AND b.ends_at >= ?
        ORDER BY b.starts_at`).bind(fromIso).all();
  const now = Date.now();
  const grouped = new Map;
  for (const row of rows.results ?? []) {
    if (!row.table_id)
      continue;
    const list = grouped.get(row.table_id) ?? [];
    if (list.length < limitPerTable)
      list.push(bookingView(row, now));
    grouped.set(row.table_id, list);
  }
  return grouped;
}
async function liveBookingsByDevice(db, fromIso, limitPerDevice = 2) {
  const rows = await db.prepare(`${baseSelect}
        WHERE b.status IN ('pending','confirmed') AND b.ends_at >= ?
        ORDER BY b.starts_at`).bind(fromIso).all();
  const list = rows.results ?? [];
  if (!list.length)
    return new Map;
  const links = await db.prepare(`SELECT booking_id, device_id FROM booking_devices
        WHERE booking_id IN (${list.map(() => "?").join(",")})`).bind(...list.map((row) => row.id)).all();
  const now = Date.now();
  const views = new Map(list.map((row) => [row.id, bookingView(row, now)]));
  const grouped = new Map;
  for (const link of links.results ?? []) {
    const view = views.get(link.booking_id);
    if (!view)
      continue;
    const devices = grouped.get(link.device_id) ?? [];
    if (devices.length < limitPerDevice)
      devices.push(view);
    grouped.set(link.device_id, devices);
  }
  return grouped;
}
function registerStage4(app) {
  app.get("/api/bookings", async (c) => {
    const settings = await getSettings(c.env.DB);
    if (!settings)
      return fail(c, 503, "settings", "Settings are missing.");
    const dateParam = c.req.query("date");
    const status = c.req.query("status");
    const now = nowIso();
    let where = "";
    const binds = [];
    try {
      await purgeExpiredBookings(c.env.DB);
    } catch (error) {
      console.error("booking purge failed", error);
    }
    if (dateParam) {
      if (!isDate(dateParam))
        return fail(c, 400, "date", "Use a YYYY-MM-DD date.");
      const start = dayStart(settings, dateParam);
      const end = new Date(start.getTime() + 86400000);
      where = "WHERE b.starts_at >= ? AND b.starts_at < ?";
      binds.push(start.toISOString(), end.toISOString());
    } else {
      where = `WHERE b.status IN ('pending','confirmed','seated') AND b.ends_at >= ?`;
      binds.push(new Date(Date.now() - 2 * 3600000).toISOString());
    }
    if (status !== "seated")
      where += ` AND b.status <> 'seated'`;
    if (status && status !== "all") {
      if (!["pending", "confirmed", "seated", "completed", "cancelled", "no_show"].includes(status))
        return fail(c, 400, "status", "Unknown booking status.");
      where += " AND b.status = ?";
      binds.push(status);
    }
    const rows = await c.env.DB.prepare(`${baseSelect} ${where} ORDER BY b.starts_at LIMIT 300`).bind(...binds).all();
    const nowMs = Date.parse(now);
    const bookings = (rows.results ?? []).map((row) => bookingView(row, nowMs));
    const today = localDate(settings);
    const todayStart = dayStart(settings, today);
    const countsStart = dateParam ? dayStart(settings, dateParam) : todayStart;
    const countsEnd = new Date(countsStart.getTime() + 86400000);
    const counts = await c.env.DB.prepare(`SELECT
         SUM(CASE WHEN status IN ('pending','confirmed') THEN 1 ELSE 0 END) AS live,
         SUM(CASE WHEN status = 'cancelled' THEN 1 ELSE 0 END) AS cancelled,
         SUM(CASE WHEN status = 'no_show' THEN 1 ELSE 0 END) AS no_show,
         SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END) AS completed
       FROM bookings WHERE starts_at >= ? AND starts_at < ?`).bind(countsStart.toISOString(), countsEnd.toISOString()).first();
    return c.json({
      bookings,
      date: dateParam && isDate(dateParam) ? dateParam : today,
      today,
      counts: {
        live: Number(counts?.live ?? 0),
        cancelled: Number(counts?.cancelled ?? 0),
        no_show: Number(counts?.no_show ?? 0),
        completed: Number(counts?.completed ?? 0)
      },
      timezone: settings.timezone
    });
  });
  app.post("/api/bookings", async (c) => {
    const staff = c.get("staff");
    const settings = await getSettings(c.env.DB);
    if (!settings)
      return fail(c, 503, "settings", "Settings are missing.");
    const body = await c.req.json().catch(() => null);
    if (!body)
      return fail(c, 400, "body", "Send the booking details.");
    const customerName = typeof body.customerName === "string" ? body.customerName.trim() : "";
    const customerPhone = typeof body.customerPhone === "string" ? body.customerPhone.trim() : "";
    const notes = typeof body.notes === "string" ? body.notes.trim() : "";
    if (typeof body.isPaid !== "boolean")
      return fail(c, 400, "payment", "Choose whether the booking is paid or not.");
    const isPaid = body.isPaid;
    const source = SOURCES.includes(body.source) ? body.source : "phone";
    const expectedGuests = Number(body.expectedGuests ?? 1);
    const durationMinutes = Number(body.durationMinutes);
    const startsAt = typeof body.startsAt === "string" ? new Date(body.startsAt) : null;
    const deviceIds = Array.isArray(body.deviceIds) ? [...new Set(body.deviceIds.filter((id2) => typeof id2 === "string"))] : [];
    if (customerName.length < 2 || customerName.length > 80)
      return fail(c, 400, "customer", "Enter the customer name.");
    if (customerPhone.length > 30)
      return fail(c, 400, "phone", "The phone number is too long.");
    if (customerPhone && !/^[+\d\s()-]{3,30}$/.test(customerPhone))
      return fail(c, 400, "phone", "Enter a valid phone number.");
    if (!startsAt || Number.isNaN(startsAt.getTime()))
      return fail(c, 400, "starts_at", "Choose the booking date and time.");
    if (!Number.isInteger(durationMinutes) || durationMinutes < 15 || durationMinutes > 1440)
      return fail(c, 400, "duration", "Duration must be between 15 and 1440 minutes.");
    if (!Number.isInteger(expectedGuests) || expectedGuests < 1 || expectedGuests > 30)
      return fail(c, 400, "guests", "Guests must be between 1 and 30.");
    if (notes.length > 300)
      return fail(c, 400, "notes", "Keep the note under 300 characters.");
    if (!deviceIds.length)
      return fail(c, 400, "device", "Pick at least one device.");
    const startIso = startsAt.toISOString();
    const endIso = new Date(startsAt.getTime() + durationMinutes * 60000).toISOString();
    if (Date.parse(endIso) <= Date.now())
      return fail(c, 400, "past", "Choose a slot that ends in the future.");
    const chosen = await chosenDevices(c.env.DB, deviceIds);
    if (chosen.length !== deviceIds.length)
      return fail(c, 400, "device", "A chosen device was not found.");
    const broken = outOfService(chosen, deviceIds);
    if (broken)
      return fail(c, 409, "device_unavailable", `${broken} is out of service. Pick another device or return it to service first.`);
    const tableId = tableOf(chosen);
    const clash = await conflict(c.env.DB, deviceIds, startIso, endIso, null);
    if (clash && body.allowOverlap !== true)
      return fail(c, 409, "clash", `That slot overlaps booking ${clash.code}.`, clash);
    const status = body.status === "pending" ? "pending" : "confirmed";
    const id = crypto.randomUUID();
    const now = nowIso();
    const code = await nextCode(c.env.DB, settings);
    const program = loyaltyProgram(settings);
    const loyaltyCode = normalizeCard(body.loyaltyCode);
    let card = null;
    let stamped = null;
    if (loyaltyCode) {
      if (!program.enabled)
        return fail(c, 409, "loyalty_disabled", "Enable the loyalty program first.");
      card = await loadCustomerByCode(c.env.DB, loyaltyCode);
      if (!card)
        return fail(c, 404, "loyalty_card", "No loyalty card matches that code.");
      if (card.status !== "active")
        return fail(c, 409, "loyalty_blocked", "This loyalty card is blocked.");
    }
    if (!loyaltyCode && program.enabled && customerName) {
      const enrol = await findOrCreateCard(c.env.DB, {
        name: customerName,
        phone: customerPhone || null,
        createdBy: staff.id
      });
      card = enrol.card;
    }
    const statements = [
      await legacyInsert(c.env.DB, "bookings", [
        "id",
        "code",
        "customer_name",
        "customer_phone",
        "table_id",
        "starts_at",
        "ends_at",
        "status",
        "source",
        "expected_guests",
        "notes",
        "is_paid",
        "created_by",
        "created_at",
        "updated_at",
        "loyalty_customer_id"
      ], [
        id,
        code,
        customerName,
        customerPhone || null,
        tableId,
        startIso,
        endIso,
        status,
        source,
        expectedGuests,
        notes || null,
        isPaid ? 1 : 0,
        staff.id,
        now,
        now,
        card?.id ?? null
      ], { resource_id: tableId ?? "", staff_id: staff.id, staff_name: staff.full_name })
    ];
    const rates = new Map(chosen.map((device) => [device.id, device.hourly_rate_minor]));
    for (const deviceId of deviceIds)
      statements.push(c.env.DB.prepare("INSERT INTO booking_devices (booking_id, device_id, hourly_rate_minor) VALUES (?, ?, ?)").bind(id, deviceId, rates.get(deviceId) ?? 0));
    if (card && program.enabled && program.stampTrigger === "created") {
      const plan = planPoints(program, durationMinutes, Number(card.stamps ?? 0), Number(card.rewards ?? 0));
      statements.push(...stampStatements(c.env.DB, {
        customerId: card.id,
        plan,
        bookingId: id,
        goal: program.stampGoal,
        at: now,
        note: `Stamp from booking ${code}`
      }));
      stamped = { plan, goal: program.stampGoal };
    }
    try {
      await c.env.DB.batch(statements);
    } catch (error) {
      if (/UNIQUE constraint|duplicate key/i.test(String(error)))
        return fail(c, 409, "booking", "Could not save the booking. Check the slot and devices.");
      console.error("booking create failed", error);
      return fail(c, 500, "server", "The booking could not be saved. Please try again.");
    }
    await audit(c, "booking.create", "bookings", id, null, {
      code,
      customerName,
      tableId,
      startIso,
      endIso,
      status,
      isPaid,
      deviceIds,
      loyalty: card ? { cardCode: card.card_code, stamp: stamped } : null
    });
    const row = await c.env.DB.prepare(`${baseSelect} WHERE b.id = ?`).bind(id).first();
    return c.json({ booking: row ? bookingView(row, Date.now()) : null }, 201);
  });
  app.patch("/api/bookings/:id", async (c) => {
    const id = c.req.param("id");
    const settings = await getSettings(c.env.DB);
    if (!settings)
      return fail(c, 503, "settings", "Settings are missing.");
    const row = await c.env.DB.prepare(`${baseSelect} WHERE b.id = ?`).bind(id).first();
    if (!row)
      return fail(c, 404, "booking", "Booking not found.");
    if (!["pending", "confirmed"].includes(row.status))
      return fail(c, 409, "status", "Only pending or confirmed bookings can be edited.");
    const body = await c.req.json().catch(() => null);
    if (!body)
      return fail(c, 400, "body", "Send the booking details.");
    const customerName = typeof body.customerName === "string" ? body.customerName.trim() : row.customer_name;
    const customerPhone = typeof body.customerPhone === "string" ? body.customerPhone.trim() : row.customer_phone ?? "";
    const notes = typeof body.notes === "string" ? body.notes.trim() : row.notes ?? "";
    const isPaid = typeof body.isPaid === "boolean" ? body.isPaid : Boolean(row.is_paid);
    const source = SOURCES.includes(body.source) ? body.source : row.source;
    const expectedGuests = Number(body.expectedGuests ?? row.expected_guests);
    const startDate = typeof body.startsAt === "string" ? new Date(body.startsAt) : new Date(row.starts_at);
    const currentMinutes = Math.max(15, Math.round((Date.parse(row.ends_at) - Date.parse(row.starts_at)) / 60000));
    const durationMinutes = Number(body.durationMinutes ?? currentMinutes);
    const deviceIds = Array.isArray(body.deviceIds) ? [...new Set(body.deviceIds.filter((value) => typeof value === "string"))] : null;
    if (customerName.length < 2 || customerName.length > 80)
      return fail(c, 400, "customer", "Enter the customer name.");
    if (customerPhone.length > 30 || customerPhone && !/^[+\d\s()-]{3,30}$/.test(customerPhone))
      return fail(c, 400, "phone", "Enter a valid phone number.");
    if (Number.isNaN(startDate.getTime()))
      return fail(c, 400, "starts_at", "Choose the booking date and time.");
    if (!Number.isInteger(durationMinutes) || durationMinutes < 15 || durationMinutes > 1440)
      return fail(c, 400, "duration", "Duration must be between 15 and 1440 minutes.");
    if (!Number.isInteger(expectedGuests) || expectedGuests < 1 || expectedGuests > 30)
      return fail(c, 400, "guests", "Guests must be between 1 and 30.");
    if (notes.length > 300)
      return fail(c, 400, "notes", "Keep the note under 300 characters.");
    const startIso = startDate.toISOString();
    const endIso = new Date(startDate.getTime() + durationMinutes * 60000).toISOString();
    if (Date.parse(endIso) <= Date.now())
      return fail(c, 400, "past", "Choose a slot that ends in the future.");
    const finalDeviceIds = deviceIds ?? await devicesOf(c.env.DB, id);
    if (!finalDeviceIds.length)
      return fail(c, 400, "device", "Pick at least one device.");
    const chosen = await chosenDevices(c.env.DB, finalDeviceIds);
    if (chosen.length !== finalDeviceIds.length)
      return fail(c, 400, "device", "A chosen device was not found.");
    const broken = outOfService(chosen, finalDeviceIds);
    if (broken)
      return fail(c, 409, "device_unavailable", `${broken} is out of service. Pick another device or return it to service first.`);
    const tableId = tableOf(chosen);
    const clash = await conflict(c.env.DB, finalDeviceIds, startIso, endIso, id);
    if (clash && body.allowOverlap !== true)
      return fail(c, 409, "clash", `That slot overlaps booking ${clash.code}.`, clash);
    const program = loyaltyProgram(settings);
    let loyaltyCustomerId = row.loyalty_customer_id;
    if (body.loyaltyCode !== undefined) {
      const loyaltyCode = normalizeCard(body.loyaltyCode);
      loyaltyCustomerId = null;
      if (loyaltyCode) {
        if (!program.enabled)
          return fail(c, 409, "loyalty_disabled", "Enable the loyalty program first.");
        const card = await loadCustomerByCode(c.env.DB, loyaltyCode);
        if (!card)
          return fail(c, 404, "loyalty_card", "No loyalty card matches that code.");
        if (card.status !== "active")
          return fail(c, 409, "loyalty_blocked", "This loyalty card is blocked.");
        loyaltyCustomerId = card.id;
      }
    }
    const now = nowIso();
    const statements = [
      c.env.DB.prepare(`UPDATE bookings SET customer_name = ?, customer_phone = ?, table_id = ?,
           starts_at = ?, ends_at = ?, source = ?, expected_guests = ?, notes = ?,
           is_paid = ?, loyalty_customer_id = ?, updated_at = ?
         WHERE id = ?`).bind(customerName, customerPhone || null, tableId, startIso, endIso, source, expectedGuests, notes || null, isPaid ? 1 : 0, loyaltyCustomerId, now, id)
    ];
    if (deviceIds) {
      statements.push(c.env.DB.prepare("DELETE FROM booking_devices WHERE booking_id = ?").bind(id));
      const rates = new Map(chosen.map((device) => [device.id, device.hourly_rate_minor]));
      for (const deviceId of deviceIds)
        statements.push(c.env.DB.prepare("INSERT INTO booking_devices (booking_id, device_id, hourly_rate_minor) VALUES (?, ?, ?)").bind(id, deviceId, rates.get(deviceId) ?? 0));
    }
    try {
      await c.env.DB.batch(statements);
    } catch (error) {
      if (/UNIQUE constraint|duplicate key/i.test(String(error)))
        return fail(c, 409, "booking", "Could not save the booking. Check the slot and devices.");
      console.error("booking update failed", error);
      return fail(c, 500, "server", "The booking could not be saved. Please try again.");
    }
    await audit(c, "booking.update", "bookings", id, row, {
      customerName,
      tableId,
      startIso,
      endIso,
      expectedGuests,
      isPaid
    });
    const updated = await c.env.DB.prepare(`${baseSelect} WHERE b.id = ?`).bind(id).first();
    return c.json({ booking: updated ? bookingView(updated, Date.now()) : null });
  });
  app.post("/api/bookings/:id/status", async (c) => {
    const staff = c.get("staff");
    const id = c.req.param("id");
    const row = await c.env.DB.prepare(`${baseSelect} WHERE b.id = ?`).bind(id).first();
    if (!row)
      return fail(c, 404, "booking", "Booking not found.");
    const body = await c.req.json().catch(() => null);
    const action = typeof body?.action === "string" ? body.action : "";
    if (!FLOW[action])
      return fail(c, 400, "action", "Unknown booking action.");
    if (!FLOW[action].includes(row.status))
      return fail(c, 409, "transition", `Cannot ${action} a ${row.status} booking.`);
    const target = TARGET[action];
    if (action === "seat") {
      const live = await c.env.DB.prepare(`SELECT d.label
           FROM booking_devices bd
           JOIN devices d ON d.id = bd.device_id
           JOIN session_devices sd ON sd.device_id = bd.device_id AND sd.released_at IS NULL
           JOIN play_sessions ps ON ps.id = sd.session_id AND ps.status = 'open'
          WHERE bd.booking_id = ?
          LIMIT 1`).bind(id).first();
      if (live)
        return fail(c, 409, "device_live", `${live.label} has an open session; close it first.`);
    }
    const now = nowIso();
    const settings = await getSettings(c.env.DB);
    const reason = typeof body?.reason === "string" && body.reason.trim() ? body.reason.trim().slice(0, 200) : null;
    const statements = [];
    if (action === "cancel")
      statements.push(c.env.DB.prepare(`UPDATE bookings SET status = 'cancelled', cancelled_at = ?, cancel_reason = ?,
             cancelled_by = ?, updated_at = ? WHERE id = ?`).bind(now, reason, staff.id, now, id));
    else
      statements.push(c.env.DB.prepare("UPDATE bookings SET status = ?, updated_at = ? WHERE id = ?").bind(target, now, id));
    let stamped = null;
    if (settings && row.loyalty_customer_id && (action === "seat" || action === "complete")) {
      const program = loyaltyProgram(settings);
      if (program.enabled && program.stampTrigger === "honored") {
        const card = await c.env.DB.prepare("SELECT * FROM loyalty_customers WHERE id = ?").bind(row.loyalty_customer_id).first();
        const already = await c.env.DB.prepare(`SELECT 1 AS n FROM loyalty_ledger WHERE booking_id = ? AND kind = 'stamp'`).bind(id).first();
        const bookedMinutes = Math.max(0, Math.round((Date.parse(row.ends_at) - Date.parse(row.starts_at)) / 60000));
        if (card && card.status === "active" && !already) {
          const plan = planPoints(program, bookedMinutes, Number(card.stamps ?? 0), Number(card.rewards ?? 0));
          statements.push(...stampStatements(c.env.DB, {
            customerId: card.id,
            plan,
            bookingId: id,
            goal: program.stampGoal,
            at: now,
            note: `Stamp from booking ${row.code}`
          }));
          stamped = { plan, goal: program.stampGoal };
        }
      }
    }
    try {
      await c.env.DB.batch(statements);
    } catch (error) {
      console.error("booking status failed", error);
      return fail(c, 409, "booking", "Could not update the booking. Please retry.");
    }
    await audit(c, `booking.${action}`, "bookings", id, { status: row.status }, {
      status: target,
      reason,
      loyalty: stamped ? { cardCode: row.loyalty_card_code, stamp: stamped } : null
    });
    const updated = await c.env.DB.prepare(`${baseSelect} WHERE b.id = ?`).bind(id).first();
    return c.json({ booking: updated ? bookingView(updated, Date.now()) : null });
  });
}
async function devicesOf(db, bookingId) {
  const result = await db.prepare("SELECT device_id FROM booking_devices WHERE booking_id = ?").bind(bookingId).all();
  return (result.results ?? []).map((row) => row.device_id);
}

// src/worker/sessionAttention.ts
var DUE_SOON_MS = 15 * 60000;
function localParts(at, timeZone) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23"
  }).formatToParts(at);
  const value = (type) => Number(parts.find((part) => part.type === type)?.value);
  return {
    year: value("year"),
    month: value("month"),
    day: value("day"),
    hour: value("hour"),
    minute: value("minute"),
    second: value("second")
  };
}
function zoneOffset(at, timeZone) {
  const parts = localParts(at, timeZone);
  const asUtc = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
  return asUtc - Math.floor(at.getTime() / 1000) * 1000;
}
function wallTimeToUtc(year, month, day, hour, minute, timeZone) {
  const guess = Date.UTC(year, month - 1, day, hour, minute);
  let result = new Date(guess - zoneOffset(new Date(guess), timeZone));
  result = new Date(guess - zoneOffset(result, timeZone));
  return result;
}
function closingOnLocalDay(settings, parts) {
  const [rawHour, rawMinute] = settings.closing_time.split(":").map(Number);
  const hour = Number.isInteger(rawHour) && rawHour >= 0 && rawHour <= 23 ? rawHour : 4;
  const minute = Number.isInteger(rawMinute) && rawMinute >= 0 && rawMinute <= 59 ? rawMinute : 0;
  return wallTimeToUtc(parts.year, parts.month, parts.day, hour, minute, settings.timezone);
}
function previousLocalDay(parts) {
  const date = new Date(Date.UTC(parts.year, parts.month - 1, parts.day - 1));
  return {
    year: date.getUTCFullYear(),
    month: date.getUTCMonth() + 1,
    day: date.getUTCDate()
  };
}
function latestClosing(settings, now) {
  const parts = localParts(now, settings.timezone);
  const today = closingOnLocalDay(settings, parts);
  if (today.getTime() <= now.getTime())
    return today;
  return closingOnLocalDay(settings, previousLocalDay(parts));
}
function sessionAttention(settings, session, now = new Date) {
  const started = new Date(session.started_at).getTime();
  if (!Number.isFinite(started))
    return null;
  if (started < latestClosing(settings, now).getTime())
    return "closing";
  if (session.planned_end_at) {
    const planned = new Date(session.planned_end_at).getTime();
    if (Number.isFinite(planned)) {
      if (now.getTime() >= planned)
        return "overdue";
      if (planned - now.getTime() <= DUE_SOON_MS)
        return "due";
    }
  }
  if ((now.getTime() - started) / 60000 >= settings.max_session_minutes)
    return "overtime";
  return null;
}

// src/worker/stage1.ts
var QR_KEY = "settings/ewallet-qr";
var QR_TYPES = new Set(["image/png", "image/jpeg", "image/webp"]);
var QR_MAX = 300 * 1024;
var qrUploadLimit = bodyLimit({
  maxSize: QR_MAX + 8 * 1024,
  onError: (c) => fail(c, 413, "file_size", "Keep the image under 300 KB.")
});
var ZONES = ["main", "vip", "outdoor", "counter"];
var settingsView = (row) => ({
  cafeName: row.cafe_name,
  currency: row.currency,
  currencySymbol: row.currency_symbol,
  currencyDecimals: row.currency_decimals,
  timezone: row.timezone,
  locale: row.default_locale,
  taxRateBp: row.tax_rate_bp,
  taxInclusive: row.tax_inclusive,
  maxSessionMinutes: row.max_session_minutes,
  roundingMinutes: row.rounding_minutes,
  minimumChargeMinutes: row.minimum_charge_minutes,
  closingTime: row.closing_time,
  approvalThresholdMinor: row.approval_threshold_minor,
  ewalletName: row.ewallet_name,
  ewalletAddress: row.ewallet_address,
  hasQr: Boolean(row.ewallet_qr_r2_key),
  loyaltyEnabled: Boolean(row.loyalty_enabled),
  loyaltyStampGoal: Number(row.loyalty_stamp_goal ?? 0),
  loyaltyStampTrigger: row.loyalty_stamp_trigger === "created" ? "created" : "honored",
  loyaltyRewardKind: row.loyalty_reward_kind === "fixed" ? "fixed" : "percent",
  loyaltyRewardBp: Number(row.loyalty_reward_bp ?? 0),
  loyaltyRewardMinor: Number(row.loyalty_reward_minor ?? 0)
});
var deviceView = (row) => ({
  id: row.id,
  label: row.label,
  serial: row.serial,
  status: row.status,
  notes: row.notes,
  typeId: row.type_id,
  typeCode: row.type_code,
  typeName: row.type_name,
  hourlyRateMinor: row.hourly_rate_minor,
  tableId: row.table_id,
  tableName: row.table_name
});
async function listDevices(db) {
  const result = await db.prepare(`SELECT d.id, d.label, d.serial, d.status, d.notes,
              t.id AS type_id, t.code AS type_code, t.name AS type_name,
              t.hourly_rate_minor,
              ctd.table_id, ct.name AS table_name
         FROM devices d
         JOIN device_types t ON t.id = d.device_type_id
         LEFT JOIN cafe_table_devices ctd ON ctd.device_id = d.id
         LEFT JOIN cafe_tables ct ON ct.id = ctd.table_id
        WHERE d.deleted_at IS NULL
        ORDER BY t.sort_order, d.label`).all();
  return result.results ?? [];
}
async function listTables(db) {
  const result = await db.prepare(`SELECT id, name, zone, seats, active, sort_order, hourly_rate_minor
         FROM cafe_tables WHERE deleted_at IS NULL ORDER BY sort_order, name`).all();
  return result.results ?? [];
}
async function listTypes(db) {
  const result = await db.prepare("SELECT id, code, name, hourly_rate_minor, min_minutes FROM device_types ORDER BY sort_order").all();
  return (result.results ?? []).map((row) => ({
    id: row.id,
    code: row.code,
    name: row.name,
    hourlyRateMinor: row.hourly_rate_minor,
    minMinutes: row.min_minutes
  }));
}
var openSessionView = (row, settings, now) => ({
  id: row.id,
  startedAt: row.started_at,
  itemsTotalMinor: row.items_amount_minor,
  devicesCount: Number(row.devices_count),
  staffName: row.staff_name,
  customerName: row.customer_name ?? "",
  plannedEndAt: row.planned_end_at,
  attention: sessionAttention(settings, { started_at: row.started_at, planned_end_at: row.planned_end_at }, now)
});
var tableView = (row, devices, session = null, bookings = []) => ({
  id: row.id,
  name: row.name,
  zone: row.zone,
  seats: row.seats,
  active: Boolean(row.active),
  hourlyRateMinor: row.hourly_rate_minor,
  devices: devices.filter((device) => device.tableId === row.id),
  bookings,
  reservedNow: bookings.some((booking) => booking.isNow),
  session
});
function registerStage1(app) {
  app.get("/api/floor", async (c) => {
    const [settings, devices, tables] = await Promise.all([
      getSettings(c.env.DB),
      listDevices(c.env.DB),
      listTables(c.env.DB)
    ]);
    if (!settings)
      return fail(c, 503, "settings", "Settings are missing.");
    const view = devices.map(deviceView);
    const now = new Date;
    const todayStart = dayStart(settings, localDate(settings, now));
    const todayEnd = new Date(todayStart.getTime() + 86400000);
    const [liveSessions, deviceSessions, bookingsByTable, bookingsByDevice, bookingSummary] = await Promise.all([
      c.env.DB.prepare(`SELECT ps.id, ps.table_id, ps.started_at, ps.planned_end_at, ps.items_amount_minor,
                ps.customer_name, s.full_name AS staff_name,
                (SELECT COUNT(*) FROM session_devices sd
                  WHERE sd.session_id = ps.id AND sd.released_at IS NULL) AS devices_count
           FROM play_sessions ps
           JOIN staff s ON s.id = ps.opened_by
          WHERE ps.status = 'open'`).all(),
      c.env.DB.prepare(`SELECT sd.device_id, ps.id, ps.table_id, ps.started_at, ps.planned_end_at,
                ps.items_amount_minor, ps.customer_name, s.full_name AS staff_name,
                (SELECT COUNT(*) FROM session_devices sd2
                  WHERE sd2.session_id = ps.id AND sd2.released_at IS NULL) AS devices_count
           FROM session_devices sd
           JOIN play_sessions ps ON ps.id = sd.session_id
           JOIN staff s ON s.id = ps.opened_by
          WHERE sd.released_at IS NULL AND ps.status = 'open'`).all(),
      liveBookingsByTable(c.env.DB, new Date(now.getTime() - 3600000).toISOString()),
      liveBookingsByDevice(c.env.DB, new Date(now.getTime() - 3600000).toISOString()),
      c.env.DB.prepare(`SELECT COUNT(*) AS n, MIN(starts_at) AS next
           FROM bookings
          WHERE status IN ('pending','confirmed','seated')
            AND starts_at >= ? AND starts_at < ?`).bind(todayStart.toISOString(), todayEnd.toISOString()).first()
    ]);
    const byTable = new Map((liveSessions.results ?? []).filter((row) => row.table_id).map((row) => [row.table_id, row]));
    const byDevice = new Map((deviceSessions.results ?? []).map((row) => [row.device_id, row]));
    const floorDevices = view.map((device) => {
      const row = byDevice.get(device.id);
      return {
        ...device,
        session: row ? openSessionView(row, settings, now) : null,
        bookings: bookingsByDevice.get(device.id) ?? []
      };
    });
    const liveIds = new Set([
      ...(liveSessions.results ?? []).map((row) => row.id),
      ...(deviceSessions.results ?? []).map((row) => row.id)
    ]);
    const zoneOrder = new Map(ZONES.map((zone, index) => [zone, index]));
    const zones = [...new Set(tables.map((table) => table.zone))].sort((a, b) => (zoneOrder.get(a) ?? 9) - (zoneOrder.get(b) ?? 9)).map((zone) => ({
      zone,
      tables: tables.filter((table) => table.zone === zone).map((table) => {
        const row = byTable.get(table.id);
        return tableView(table, view, row ? openSessionView(row, settings, now) : null, bookingsByTable.get(table.id) ?? []);
      })
    }));
    return c.json({
      currencySymbol: settings.currency_symbol,
      currencyDecimals: settings.currency_decimals,
      devices: floorDevices,
      liveCount: liveIds.size,
      zones,
      unassigned: view.filter((device) => !device.tableId && device.status !== "retired"),
      typeCount: (await listTypes(c.env.DB)).length,
      bookings: {
        todayCount: Number(bookingSummary?.n ?? 0),
        nextStartsAt: bookingSummary?.next ?? null
      }
    });
  });
  app.get("/api/admin/catalog", async (c) => {
    if (!canManage(c.get("staff")))
      return fail(c, 403, "role", "Only an admin can manage the floor.");
    const [settings, devices, tables, types] = await Promise.all([
      getSettings(c.env.DB),
      listDevices(c.env.DB),
      listTables(c.env.DB),
      listTypes(c.env.DB)
    ]);
    if (!settings)
      return fail(c, 503, "settings", "Settings are missing.");
    const view = devices.map(deviceView);
    return c.json({
      settings: settingsView(settings),
      types,
      devices: view,
      tables: tables.map((table) => tableView(table, view))
    });
  });
  app.patch("/api/settings", async (c) => {
    if (!canManage(c.get("staff")))
      return fail(c, 403, "role", "Only an admin can edit settings.");
    const current = await getSettings(c.env.DB);
    if (!current)
      return fail(c, 503, "settings", "Settings are missing.");
    const body = await c.req.json().catch(() => null);
    const cafeName = typeof body?.cafeName === "string" ? body.cafeName.trim() : "";
    const currency = typeof body?.currency === "string" ? body.currency.trim().toUpperCase() : "";
    const currencySymbol = typeof body?.currencySymbol === "string" ? body.currencySymbol.trim() : "";
    const currencyDecimals = Number(body?.currencyDecimals);
    const timezone = typeof body?.timezone === "string" ? body.timezone.trim() : "";
    const ewalletName = typeof body?.ewalletName === "string" ? body.ewalletName.trim() : "";
    const ewalletAddress = typeof body?.ewalletAddress === "string" ? body.ewalletAddress.trim() : "";
    const approvalGiven = body?.approvalThresholdMinor !== undefined;
    const approvalThresholdMinor = approvalGiven ? Number(body.approvalThresholdMinor) : current.approval_threshold_minor;
    if (approvalGiven && c.get("staff").role !== "superadmin")
      return fail(c, 403, "role", "Only the owner can change the approval threshold.");
    if (!Number.isInteger(approvalThresholdMinor) || approvalThresholdMinor < 0 || approvalThresholdMinor > 1e8)
      return fail(c, 400, "approval_threshold", "Enter a valid approval threshold.");
    if (cafeName.length < 2 || cafeName.length > 80)
      return fail(c, 400, "cafe_name", "Enter the business name.");
    if (!/^[A-Z]{3,4}$/.test(currency))
      return fail(c, 400, "currency", "Use a three-letter currency code, e.g. SYP.");
    if (!currencySymbol || currencySymbol.length > 6)
      return fail(c, 400, "currency_symbol", "Enter the currency symbol.");
    if (!Number.isInteger(currencyDecimals) || currencyDecimals < 0 || currencyDecimals > 2)
      return fail(c, 400, "currency_decimals", "Decimals must be 0, 1 or 2.");
    try {
      new Intl.DateTimeFormat("en", { timeZone: timezone });
    } catch {
      return fail(c, 400, "timezone", "Use an IANA time zone, e.g. Asia/Damascus.");
    }
    if (ewalletAddress.length > 120)
      return fail(c, 400, "ewallet_address", "The wallet address is too long.");
    if (ewalletName.length > 60)
      return fail(c, 400, "ewallet_name", "The wallet name is too long.");
    const now = nowIso();
    await c.env.DB.prepare(`UPDATE settings SET
         cafe_name = ?, currency = ?, currency_symbol = ?, currency_decimals = ?,
         approval_threshold_minor = ?, timezone = ?, ewallet_name = ?, ewallet_address = ?,
         updated_by = ?, updated_at = ?
       WHERE id = 'default'`).bind(cafeName, currency, currencySymbol, currencyDecimals, approvalThresholdMinor, timezone, ewalletName || null, ewalletAddress || null, c.get("staff").id, now).run();
    await audit(c, "settings.update", "settings", "default", current, {
      cafeName,
      currency,
      currencySymbol,
      currencyDecimals,
      timezone,
      ewalletName,
      ewalletAddress,
      approvalThresholdMinor
    });
    const updated = await getSettings(c.env.DB);
    return c.json({ settings: updated ? settingsView(updated) : null });
  });
  app.post("/api/admin/types", async (c) => {
    if (!canManage(c.get("staff")))
      return fail(c, 403, "role", "Only an admin can edit rates.");
    const body = await c.req.json().catch(() => null);
    if (!Array.isArray(body?.rates))
      return fail(c, 400, "rates", "Send the rate list.");
    const types = await listTypes(c.env.DB);
    const byId = new Map(types.map((type) => [type.id, type]));
    const parsed = [];
    for (const entry of body.rates) {
      const id = typeof entry?.id === "string" ? entry.id : "";
      const current = byId.get(id);
      if (!current)
        return fail(c, 400, "type", "Unknown device type.");
      const name = typeof entry?.name === "string" ? entry.name.trim() : current.name;
      const hourlyRateMinor = Number(entry?.hourlyRateMinor);
      const minMinutes = Number(entry?.minMinutes ?? 0);
      if (name.length < 2 || name.length > 40)
        return fail(c, 400, "name", "Enter a device type name of 2 to 40 characters.");
      if (!Number.isInteger(hourlyRateMinor) || hourlyRateMinor < 0 || hourlyRateMinor > 1e8)
        return fail(c, 400, "rate", "Enter a valid hourly rate of 0 or more.");
      if (!Number.isInteger(minMinutes) || minMinutes < 0 || minMinutes > 240)
        return fail(c, 400, "minutes", "Minimum minutes must be between 0 and 240.");
      parsed.push({ id, name, hourlyRateMinor, minMinutes });
    }
    const now = nowIso();
    await c.env.DB.batch(parsed.map((rate) => c.env.DB.prepare("UPDATE device_types SET name = ?, hourly_rate_minor = ?, min_minutes = ?, updated_at = ? WHERE id = ?").bind(rate.name, rate.hourlyRateMinor, rate.minMinutes, now, rate.id)));
    await audit(c, "rates.update", "device_types", "all", types, parsed);
    return c.json({ types: await listTypes(c.env.DB) });
  });
  app.post("/api/admin/types/new", async (c) => {
    if (!canManage(c.get("staff")))
      return fail(c, 403, "role", "Only an admin can add device types.");
    const body = await c.req.json().catch(() => null);
    const code = typeof body?.code === "string" ? body.code.trim().toUpperCase() : "";
    const name = typeof body?.name === "string" ? body.name.trim() : "";
    const hourlyRateMinor = Number(body?.hourlyRateMinor ?? 0);
    const minMinutes = Number(body?.minMinutes ?? 0);
    if (!/^[A-Z0-9_-]{2,12}$/.test(code))
      return fail(c, 400, "code", "Use 2–12 letters, digits, dashes or underscores.");
    if (name.length < 2 || name.length > 40)
      return fail(c, 400, "name", "Enter a device type name of 2 to 40 characters.");
    if (!Number.isInteger(hourlyRateMinor) || hourlyRateMinor < 0 || hourlyRateMinor > 1e8)
      return fail(c, 400, "rate", "Enter a valid hourly rate of 0 or more.");
    if (!Number.isInteger(minMinutes) || minMinutes < 0 || minMinutes > 240)
      return fail(c, 400, "minutes", "Minimum minutes must be between 0 and 240.");
    const next = await c.env.DB.prepare("SELECT COALESCE(MAX(sort_order), 0) + 1 AS next FROM device_types").first();
    const id = crypto.randomUUID();
    const now = nowIso();
    try {
      await c.env.DB.prepare(`INSERT INTO device_types
           (id, code, name, hourly_rate_minor, min_minutes, sort_order, active, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)`).bind(id, code, name, hourlyRateMinor, minMinutes, Number(next?.next ?? 1), now, now).run();
    } catch {
      return fail(c, 409, "code_taken", "That device type code is already used.");
    }
    await audit(c, "type.create", "device_types", id, null, {
      code,
      name,
      hourlyRateMinor,
      minMinutes
    });
    return c.json({ types: await listTypes(c.env.DB) }, 201);
  });
  app.post("/api/admin/devices", async (c) => {
    if (!canManage(c.get("staff")))
      return fail(c, 403, "role", "Only an admin can add devices.");
    const body = await c.req.json().catch(() => null);
    const typeId = typeof body?.typeId === "string" ? body.typeId : "";
    const label = typeof body?.label === "string" ? body.label.trim() : "";
    const serial = typeof body?.serial === "string" ? body.serial.trim() : "";
    const notes = typeof body?.notes === "string" ? body.notes.trim() : "";
    if (label.length < 2 || label.length > 60)
      return fail(c, 400, "label", "Enter a device name.");
    const type = await c.env.DB.prepare("SELECT id FROM device_types WHERE id = ?").bind(typeId).first();
    if (!type)
      return fail(c, 400, "type", "Pick a device type.");
    const id = crypto.randomUUID();
    const now = nowIso();
    try {
      await c.env.DB.prepare(`INSERT INTO devices (id, device_type_id, label, serial, status, notes, created_at, updated_at)
         VALUES (?, ?, ?, ?, 'available', ?, ?, ?)`).bind(id, typeId, label, serial || null, notes || null, now, now).run();
    } catch {
      return fail(c, 409, "label_taken", "That device name is already used.");
    }
    await audit(c, "device.create", "devices", id, null, { label, typeId, serial, notes });
    const devices = await listDevices(c.env.DB);
    return c.json({ device: devices.map(deviceView).find((device) => device.id === id) }, 201);
  });
  app.patch("/api/admin/devices/:id", async (c) => {
    if (!canManage(c.get("staff")))
      return fail(c, 403, "role", "Only an admin can edit devices.");
    const id = c.req.param("id");
    const before = (await listDevices(c.env.DB)).map(deviceView).find((d) => d.id === id);
    if (!before)
      return fail(c, 404, "device", "Device not found.");
    const body = await c.req.json().catch(() => null);
    const label = typeof body?.label === "string" ? body.label.trim() : before.label;
    const serial = typeof body?.serial === "string" ? body.serial.trim() || null : before.serial;
    const notes = typeof body?.notes === "string" ? body.notes.trim() || null : before.notes;
    const status = body?.status === "maintenance" || body?.status === "retired" || body?.status === "available" ? body.status : before.status;
    if (label.length < 2 || label.length > 60)
      return fail(c, 400, "label", "Enter a device name.");
    const typeId = body && typeof body.typeId === "string" && body.typeId ? body.typeId : before.typeId;
    if (typeId !== before.typeId) {
      const type = await c.env.DB.prepare("SELECT id FROM device_types WHERE id = ?").bind(typeId).first();
      if (!type)
        return fail(c, 400, "type", "Pick a device type.");
    }
    const tableId = body && "tableId" in body ? typeof body.tableId === "string" && body.tableId ? body.tableId : null : before.tableId;
    if (tableId) {
      const table = await c.env.DB.prepare("SELECT id FROM cafe_tables WHERE id = ? AND deleted_at IS NULL").bind(tableId).first();
      if (!table)
        return fail(c, 400, "table", "That table does not exist.");
    }
    const now = nowIso();
    const statements = [
      c.env.DB.prepare("UPDATE devices SET device_type_id = ?, label = ?, serial = ?, notes = ?, status = ?, updated_at = ? WHERE id = ?").bind(typeId, label, serial, notes, status, now, id),
      c.env.DB.prepare("DELETE FROM cafe_table_devices WHERE device_id = ?").bind(id)
    ];
    if (tableId)
      statements.push(c.env.DB.prepare("INSERT INTO cafe_table_devices (table_id, device_id) VALUES (?, ?)").bind(tableId, id));
    try {
      await c.env.DB.batch(statements);
    } catch {
      return fail(c, 409, "device_update", "That device name or table is already in use.");
    }
    await audit(c, "device.update", "devices", id, before, {
      typeId,
      label,
      serial,
      notes,
      status,
      tableId
    });
    const devices = await listDevices(c.env.DB);
    return c.json({ device: devices.map(deviceView).find((device) => device.id === id) });
  });
  app.delete("/api/admin/devices/:id", async (c) => {
    if (!canManage(c.get("staff")))
      return fail(c, 403, "role", "Only an admin can remove devices.");
    const id = c.req.param("id");
    const before = (await listDevices(c.env.DB)).map(deviceView).find((d) => d.id === id);
    if (!before)
      return fail(c, 404, "device", "Device not found.");
    const removedRow = await c.env.DB.prepare("SELECT * FROM devices WHERE id = ?").bind(id).first();
    const tableLink = await c.env.DB.prepare("SELECT table_id FROM cafe_table_devices WHERE device_id = ?").bind(id).first();
    const used = await c.env.DB.prepare(`SELECT
         (SELECT COUNT(*) FROM session_devices WHERE device_id = ?) +
         (SELECT COUNT(*) FROM booking_devices WHERE device_id = ?) AS n`).bind(id, id).first();
    const now = nowIso();
    if (Number(used?.n ?? 0) > 0) {
      await c.env.DB.prepare(`UPDATE devices SET status = 'retired', deleted_at = ?, updated_at = ? WHERE id = ?`).bind(now, now, id).run();
      await audit(c, "device.retire", "devices", id, before, { status: "retired" });
      return c.json({ retired: true });
    }
    await c.env.DB.batch([
      c.env.DB.prepare("DELETE FROM cafe_table_devices WHERE device_id = ?").bind(id),
      c.env.DB.prepare("DELETE FROM devices WHERE id = ?").bind(id)
    ]);
    await audit(c, "device.remove", "devices", id, { device: removedRow ?? before, tableId: tableLink?.table_id ?? null }, null);
    return c.json({ removed: true });
  });
  app.post("/api/admin/tables", async (c) => {
    if (!canManage(c.get("staff")))
      return fail(c, 403, "role", "Only an admin can add tables.");
    const body = await c.req.json().catch(() => null);
    const name = typeof body?.name === "string" ? body.name.trim() : "";
    const zone = ZONES.includes(body?.zone) ? body.zone : "main";
    const seats = Number(body?.seats ?? 2);
    const hourlyRateMinor = body?.hourlyRateMinor === undefined || body?.hourlyRateMinor === null || body?.hourlyRateMinor === "" ? null : Number(body.hourlyRateMinor);
    if (name.length < 1 || name.length > 40)
      return fail(c, 400, "name", "Enter a table name.");
    if (!Number.isInteger(seats) || seats < 1 || seats > 30)
      return fail(c, 400, "seats", "Seats must be between 1 and 30.");
    if (hourlyRateMinor !== null && (!Number.isInteger(hourlyRateMinor) || hourlyRateMinor < 0 || hourlyRateMinor > 1e8))
      return fail(c, 400, "rate", "Enter a valid table hourly rate, or leave it empty.");
    const id = crypto.randomUUID();
    const now = nowIso();
    try {
      await c.env.DB.prepare(`INSERT INTO cafe_tables
           (id, name, zone, seats, hourly_rate_minor, sort_order, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, (SELECT COALESCE(MAX(sort_order), 0) + 1 FROM cafe_tables), ?, ?)`).bind(id, name, zone, seats, hourlyRateMinor, now, now).run();
    } catch {
      return fail(c, 409, "name_taken", "That table name is already used.");
    }
    await audit(c, "table.create", "cafe_tables", id, null, {
      name,
      zone,
      seats,
      hourlyRateMinor
    });
    return c.json({ id }, 201);
  });
  app.patch("/api/admin/tables/:id", async (c) => {
    if (!canManage(c.get("staff")))
      return fail(c, 403, "role", "Only an admin can edit tables.");
    const id = c.req.param("id");
    const before = (await listTables(c.env.DB)).find((table) => table.id === id);
    if (!before)
      return fail(c, 404, "table", "Table not found.");
    const body = await c.req.json().catch(() => null);
    const name = typeof body?.name === "string" ? body.name.trim() : before.name;
    const zone = ZONES.includes(body?.zone) ? body.zone : before.zone;
    const seats = Number(body?.seats ?? before.seats);
    const active = typeof body?.active === "boolean" ? body.active ? 1 : 0 : before.active;
    const hourlyRateMinor = body && "hourlyRateMinor" in body ? body.hourlyRateMinor === null || body.hourlyRateMinor === "" ? null : Number(body.hourlyRateMinor) : before.hourly_rate_minor;
    if (name.length < 1 || name.length > 40)
      return fail(c, 400, "name", "Enter a table name.");
    if (!Number.isInteger(seats) || seats < 1 || seats > 30)
      return fail(c, 400, "seats", "Seats must be between 1 and 30.");
    if (hourlyRateMinor !== null && (!Number.isInteger(hourlyRateMinor) || hourlyRateMinor < 0 || hourlyRateMinor > 1e8))
      return fail(c, 400, "rate", "Enter a valid table hourly rate, or leave it empty.");
    try {
      await c.env.DB.prepare(`UPDATE cafe_tables SET name = ?, zone = ?, seats = ?, hourly_rate_minor = ?,
           active = ?, updated_at = ? WHERE id = ?`).bind(name, zone, seats, hourlyRateMinor, active, nowIso(), id).run();
    } catch {
      return fail(c, 409, "name_taken", "That table name is already used.");
    }
    await audit(c, "table.update", "cafe_tables", id, before, {
      name,
      zone,
      seats,
      active,
      hourlyRateMinor
    });
    return c.json({ ok: true });
  });
  app.delete("/api/admin/tables/:id", async (c) => {
    if (!canManage(c.get("staff")))
      return fail(c, 403, "role", "Only an admin can remove tables.");
    const id = c.req.param("id");
    const before = (await listTables(c.env.DB)).find((table) => table.id === id);
    if (!before)
      return fail(c, 404, "table", "Table not found.");
    const busy = await c.env.DB.prepare(`SELECT
         (SELECT COUNT(*) FROM play_sessions WHERE table_id = ? AND status = 'open') +
         (SELECT COUNT(*) FROM bookings WHERE table_id = ? AND status IN ('pending','confirmed','seated')) AS n`).bind(id, id).first();
    if (Number(busy?.n ?? 0) > 0)
      return fail(c, 409, "table_busy", "This table has an open session or a live booking.");
    const now = nowIso();
    await c.env.DB.batch([
      c.env.DB.prepare("DELETE FROM cafe_table_devices WHERE table_id = ?").bind(id),
      c.env.DB.prepare("UPDATE cafe_tables SET deleted_at = ?, updated_at = ? WHERE id = ?").bind(now, now, id)
    ]);
    await audit(c, "table.remove", "cafe_tables", id, before, null);
    return c.json({ removed: true });
  });
  app.post("/api/settings/ewallet-qr", qrUploadLimit, async (c) => {
    if (!canManage(c.get("staff")))
      return fail(c, 403, "role", "Only an admin can change the payment QR.");
    if (!c.env.FILES)
      return fail(c, 503, "files", "File storage is not configured.");
    let form;
    try {
      form = await c.req.formData();
    } catch {
      return fail(c, 400, "file", "Send the image as form data.");
    }
    const file = form.get("file");
    if (!(file instanceof File))
      return fail(c, 400, "file", "Pick an image.");
    if (!QR_TYPES.has(file.type))
      return fail(c, 400, "file_type", "Pick a PNG, JPEG or WebP image.");
    if (file.size > QR_MAX)
      return fail(c, 413, "file_size", "Keep the image under 300 KB.");
    const current = await getSettings(c.env.DB);
    const bytes = await file.arrayBuffer();
    await c.env.FILES.put(QR_KEY, bytes, {
      httpMetadata: { contentType: file.type, cacheControl: "private, max-age=300" }
    });
    await c.env.DB.prepare(`UPDATE settings SET ewallet_qr_r2_key = ?, updated_by = ?, updated_at = ? WHERE id = 'default'`).bind(QR_KEY, c.get("staff").id, nowIso()).run();
    await audit(c, "settings.qr", "settings", "default", current, { key: QR_KEY, size: file.size });
    return c.json({ hasQr: true });
  });
  app.get("/api/settings/ewallet-qr", async (c) => {
    if (!c.env.FILES)
      return c.json({ error: "No storage." }, 404);
    const object = await c.env.FILES.get(QR_KEY);
    if (!object)
      return c.json({ error: "No QR." }, 404);
    return new Response(object.body, {
      headers: {
        "Content-Type": object.httpMetadata?.contentType || "image/png",
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff"
      }
    });
  });
  app.delete("/api/settings/ewallet-qr", async (c) => {
    if (!canManage(c.get("staff")))
      return fail(c, 403, "role", "Only an admin can change the payment QR.");
    if (c.env.FILES)
      await c.env.FILES.delete(QR_KEY);
    const current = await getSettings(c.env.DB);
    await c.env.DB.prepare(`UPDATE settings SET ewallet_qr_r2_key = NULL, updated_by = ?, updated_at = ? WHERE id = 'default'`).bind(c.get("staff").id, nowIso()).run();
    await audit(c, "settings.qr_remove", "settings", "default", current, null);
    return c.json({ hasQr: false });
  });
}

// src/worker/coupons.ts
var SCOPES = ["order", "items", "devices", "all"];
var TARGET_TYPES = ["product", "category"];
var CODE_RE = /^[A-Z0-9_-]{3,24}$/;
var MAX_MINOR2 = 1e8;
var isDate2 = (value) => /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`));
var trunc = (value, max) => {
  if (typeof value !== "string")
    return "";
  return value.trim().slice(0, max);
};
var loadCouponByCode = (db, code) => db.prepare("SELECT * FROM coupons WHERE code = ? AND deleted_at IS NULL").bind(code.trim().toUpperCase()).first();
async function evaluateOrderCoupon(db, coupon, orderId, today, options = {}) {
  if (!coupon.active)
    return { ok: false, error: { code: "coupon_inactive", message: "This coupon is not active." } };
  if (coupon.valid_from && coupon.valid_from > today)
    return {
      ok: false,
      error: { code: "coupon_scheduled", message: "This coupon is not valid yet." }
    };
  if (coupon.valid_to && coupon.valid_to < today)
    return { ok: false, error: { code: "coupon_expired", message: "This coupon has expired." } };
  if (!options.alreadyApplied && coupon.max_uses !== null && coupon.used_count >= coupon.max_uses)
    return {
      ok: false,
      error: { code: "coupon_used_up", message: "This coupon has reached its usage limit." }
    };
  if (coupon.scope === "devices")
    return {
      ok: false,
      error: {
        code: "coupon_scope",
        message: "This coupon discounts device time, not café items."
      }
    };
  const [linesResult, targetsResult] = await Promise.all([
    db.prepare(`SELECT oi.id, oi.product_id, oi.name_snapshot, oi.qty, oi.line_total_minor,
                p.category_id
           FROM order_items oi
           LEFT JOIN products p ON p.id = oi.product_id
          WHERE oi.order_id = ? AND oi.status = 'active'
          ORDER BY oi.seq`).bind(orderId).all(),
    db.prepare("SELECT target_type, target_id FROM coupon_targets WHERE coupon_id = ?").bind(coupon.id).all()
  ]);
  const lines = linesResult.results ?? [];
  if (!lines.length)
    return { ok: false, error: { code: "order_empty", message: "Add an item before using a coupon." } };
  const targets = targetsResult.results ?? [];
  const productTargets = new Set(targets.filter((target) => target.target_type === "product").map((target) => target.target_id));
  const categoryTargets = new Set(targets.filter((target) => target.target_type === "category").map((target) => target.target_id));
  const hasItemTargets = productTargets.size + categoryTargets.size > 0;
  const deviceTargets = targets.some((target) => target.target_type === "device" || target.target_type === "device_type");
  const matching = hasItemTargets ? lines.filter((line) => line.product_id !== null && productTargets.has(line.product_id) || line.category_id !== null && categoryTargets.has(line.category_id)) : lines;
  if (!matching.length)
    return {
      ok: false,
      error: {
        code: "coupon_target",
        message: deviceTargets ? "This coupon discounts device time, not café items." : "This coupon does not match any item in the order."
      }
    };
  const subtotal = lines.reduce((sum, line) => sum + line.line_total_minor, 0);
  const base = hasItemTargets ? matching.reduce((sum, line) => sum + line.line_total_minor, 0) : subtotal;
  const qty = matching.reduce((sum, line) => sum + line.qty, 0);
  if (coupon.min_qty > 0 && qty < coupon.min_qty)
    return {
      ok: false,
      error: {
        code: "coupon_minimum",
        message: `This coupon needs at least ${coupon.min_qty} items.`
      }
    };
  if (coupon.min_subtotal_minor > 0 && base < coupon.min_subtotal_minor)
    return {
      ok: false,
      error: {
        code: "coupon_minimum",
        message: "The order is below this coupon’s minimum subtotal."
      }
    };
  const raw2 = coupon.discount_type === "percent" ? Math.round(base * Number(coupon.percent_bp ?? 0) / 1e4) : Number(coupon.fixed_minor ?? 0);
  const amountMinor = Math.min(base, Math.max(0, raw2));
  if (amountMinor <= 0)
    return {
      ok: false,
      error: { code: "coupon_zero", message: "This coupon gives no discount for this order." }
    };
  return {
    ok: true,
    amountMinor,
    lines: matching.map((line) => ({
      id: line.id,
      name: line.name_snapshot,
      qty: line.qty,
      lineTotalMinor: line.line_total_minor
    }))
  };
}
var activeSessionCoupon = (db, sessionId) => db.prepare(`SELECT cr.id AS redemption_id, c.*
         FROM coupon_redemptions cr
         JOIN coupons c ON c.id = cr.coupon_id
        WHERE cr.session_id = ? AND cr.voided_at IS NULL
        LIMIT 1`).bind(sessionId).first();
var sessionBase = (coupon, charges) => coupon.scope === "all" ? charges.timeMinor + charges.itemsMinor : charges.timeMinor;
var discountOn = (coupon, base) => {
  const raw2 = coupon.discount_type === "percent" ? Math.round(base * Number(coupon.percent_bp ?? 0) / 1e4) : Number(coupon.fixed_minor ?? 0);
  return Math.min(base, Math.max(0, raw2));
};
async function sessionCouponFor(db, sessionId, charges) {
  const applied = await activeSessionCoupon(db, sessionId);
  if (!applied)
    return { discountMinor: 0, coupon: null };
  const coupon = { code: applied.code, amountMinor: 0 };
  const base = sessionBase(applied, charges);
  if (!applied.active || base <= 0)
    return { discountMinor: 0, coupon };
  if (applied.scope !== "devices" && applied.scope !== "all")
    return { discountMinor: 0, coupon };
  if (applied.min_devices > 0 && charges.liveDevices < applied.min_devices)
    return { discountMinor: 0, coupon };
  if (applied.min_subtotal_minor > 0 && base < applied.min_subtotal_minor)
    return { discountMinor: 0, coupon };
  const discountMinor = discountOn(applied, base);
  return { discountMinor, coupon: { code: applied.code, amountMinor: discountMinor } };
}
async function applySessionCouponToQuote(db, sessionId, quote) {
  const { discountMinor, coupon } = await sessionCouponFor(db, sessionId, {
    timeMinor: quote.timeMinor,
    itemsMinor: quote.itemsMinor,
    liveDevices: quote.devices.length
  });
  if (discountMinor !== quote.discountMinor) {
    quote.discountMinor = discountMinor;
    quote.totalMinor = quote.timeMinor + quote.itemsMinor - discountMinor + quote.taxMinor;
    quote.balanceMinor = quote.totalMinor - quote.paidMinor;
  }
  return coupon;
}
function evaluateSessionCoupon(coupon, charges, today) {
  if (!coupon.active)
    return { ok: false, error: { code: "coupon_inactive", message: "This coupon is not active." } };
  if (coupon.valid_from && coupon.valid_from > today)
    return {
      ok: false,
      error: { code: "coupon_scheduled", message: "This coupon is not valid yet." }
    };
  if (coupon.valid_to && coupon.valid_to < today)
    return { ok: false, error: { code: "coupon_expired", message: "This coupon has expired." } };
  if (coupon.max_uses !== null && coupon.used_count >= coupon.max_uses)
    return {
      ok: false,
      error: { code: "coupon_used_up", message: "This coupon has reached its usage limit." }
    };
  if (coupon.scope !== "devices" && coupon.scope !== "all")
    return {
      ok: false,
      error: {
        code: "coupon_scope",
        message: "This coupon discounts café orders, not play sessions."
      }
    };
  const base = sessionBase(coupon, charges);
  if (base <= 0)
    return {
      ok: false,
      error: { code: "session_empty", message: "The session has no charge to discount yet." }
    };
  if (coupon.min_devices > 0 && charges.liveDevices < coupon.min_devices)
    return {
      ok: false,
      error: {
        code: "coupon_minimum",
        message: `This coupon needs at least ${coupon.min_devices} devices.`
      }
    };
  if (coupon.min_subtotal_minor > 0 && base < coupon.min_subtotal_minor)
    return {
      ok: false,
      error: {
        code: "coupon_minimum",
        message: "The session is below this coupon’s minimum."
      }
    };
  const amountMinor = discountOn(coupon, base);
  if (amountMinor <= 0)
    return {
      ok: false,
      error: { code: "coupon_zero", message: "This coupon gives no discount here." }
    };
  return { ok: true, amountMinor };
}
function couponStatus(coupon, today) {
  if (!coupon.active)
    return "inactive";
  if (coupon.valid_from && coupon.valid_from > today)
    return "scheduled";
  if (coupon.valid_to && coupon.valid_to < today)
    return "expired";
  if (coupon.max_uses !== null && coupon.used_count >= coupon.max_uses)
    return "used_up";
  return "active";
}
var couponView = (coupon, today, targets) => ({
  id: coupon.id,
  code: coupon.code,
  description: coupon.description,
  scope: coupon.scope,
  discountType: coupon.discount_type,
  percent: coupon.percent_bp === null ? null : coupon.percent_bp / 100,
  fixedMinor: coupon.fixed_minor,
  maxUses: coupon.max_uses,
  usedCount: Number(coupon.used_count ?? 0),
  minSubtotalMinor: coupon.min_subtotal_minor,
  minQty: coupon.min_qty,
  minDevices: coupon.min_devices,
  stackable: Boolean(coupon.stackable),
  validFrom: coupon.valid_from,
  validTo: coupon.valid_to,
  active: Boolean(coupon.active),
  status: couponStatus(coupon, today),
  targets,
  createdAt: coupon.created_at
});
function parseCoupon(body) {
  const input = body ?? {};
  const code = trunc(input.code, 24).toUpperCase();
  if (!CODE_RE.test(code))
    return {
      ok: false,
      code: "code",
      message: "Use 3–24 letters, digits, dashes or underscores."
    };
  const scope = SCOPES.includes(input.scope) ? input.scope : null;
  if (!scope)
    return { ok: false, code: "scope", message: "Pick what the coupon discounts." };
  const discountType = input.discountType === "fixed" ? "fixed" : "percent";
  let percentBp = null;
  let fixedMinor = null;
  if (discountType === "percent") {
    const percent = Number(input.percent);
    if (!Number.isInteger(percent) || percent < 1 || percent > 100)
      return { ok: false, code: "percent", message: "Percent must be between 1 and 100." };
    percentBp = percent * 100;
  } else {
    const value = Number(input.fixedMinor);
    if (!Number.isInteger(value) || value <= 0 || value > MAX_MINOR2)
      return { ok: false, code: "fixed", message: "Enter a discount amount above zero." };
    fixedMinor = value;
  }
  const maxUses = input.maxUses === null || input.maxUses === undefined || input.maxUses === "" ? null : Number(input.maxUses);
  if (maxUses !== null && (!Number.isInteger(maxUses) || maxUses < 1 || maxUses > 1e6))
    return { ok: false, code: "max_uses", message: "Total uses must be a whole number above zero." };
  const minSubtotalMinor = Number(input.minSubtotalMinor ?? 0);
  if (!Number.isInteger(minSubtotalMinor) || minSubtotalMinor < 0 || minSubtotalMinor > MAX_MINOR2)
    return { ok: false, code: "min_subtotal", message: "Enter a valid minimum subtotal." };
  const minQty = Number(input.minQty ?? 0);
  if (!Number.isInteger(minQty) || minQty < 0 || minQty > 999)
    return { ok: false, code: "min_qty", message: "Minimum items must be 0 to 999." };
  const minDevices = Number(input.minDevices ?? 0);
  if (!Number.isInteger(minDevices) || minDevices < 0 || minDevices > 20)
    return { ok: false, code: "min_devices", message: "Minimum devices must be 0 to 20." };
  const validFrom = trunc(input.validFrom, 10) || null;
  const validTo = trunc(input.validTo, 10) || null;
  if (validFrom && !isDate2(validFrom))
    return { ok: false, code: "valid_from", message: "Use a valid start date." };
  if (validTo && !isDate2(validTo))
    return { ok: false, code: "valid_to", message: "Use a valid end date." };
  if (validFrom && validTo && validTo < validFrom)
    return { ok: false, code: "valid_to", message: "The end date must be after the start date." };
  const rawTargets = Array.isArray(input.targets) ? input.targets : [];
  const seen = new Set;
  const targets = [];
  for (const entry of rawTargets) {
    const type = entry?.type;
    const id = entry?.id;
    if (type === "device" || type === "device_type")
      return {
        ok: false,
        code: "target",
        message: "Device-time targets are not available yet."
      };
    if (typeof type !== "string" || !TARGET_TYPES.includes(type))
      continue;
    if (typeof id !== "string" || !id || id.length > 80)
      continue;
    const key = `${type}:${id}`;
    if (seen.has(key))
      continue;
    seen.add(key);
    targets.push({ type, id });
  }
  return {
    ok: true,
    values: {
      code,
      description: trunc(input.description, 120) || null,
      scope,
      discountType,
      percentBp,
      fixedMinor,
      maxUses,
      minSubtotalMinor,
      minQty,
      minDevices,
      stackable: input.stackable ? 1 : 0,
      validFrom,
      validTo,
      active: input.active === false ? 0 : 1,
      targets
    }
  };
}
async function knownTargets(db, targets) {
  if (!targets.length)
    return true;
  const ids = (table) => db.prepare(`SELECT id FROM ${table}`).all();
  const [products, categories] = await Promise.all([
    ids("products"),
    ids("product_categories")
  ]);
  const sets = {
    product: new Set((products.results ?? []).map((row) => row.id)),
    category: new Set((categories.results ?? []).map((row) => row.id))
  };
  return targets.every((target) => sets[target.type]?.has(target.id) ?? false);
}
async function targetRows(db, couponIds) {
  if (!couponIds.length)
    return [];
  const rows = await db.prepare(`SELECT ct.coupon_id, ct.target_type, ct.target_id,
              COALESCE(p.name, c.name, t.name, d.label) AS name
         FROM coupon_targets ct
         LEFT JOIN products p           ON ct.target_type = 'product'     AND p.id = ct.target_id
         LEFT JOIN product_categories c ON ct.target_type = 'category'    AND c.id = ct.target_id
         LEFT JOIN device_types t       ON ct.target_type = 'device_type' AND t.id = ct.target_id
         LEFT JOIN devices d            ON ct.target_type = 'device'      AND d.id = ct.target_id`).all();
  return (rows.results ?? []).filter((row) => couponIds.includes(row.coupon_id));
}
function registerCoupons(app) {
  app.get("/api/coupons", async (c) => {
    if (!canManage(c.get("staff")))
      return fail(c, 403, "role", "Only an admin can manage coupons.");
    const settings = await getSettings(c.env.DB);
    if (!settings)
      return fail(c, 503, "settings", "Settings are missing.");
    const today = localDate(settings);
    const [coupons, categories, products] = await Promise.all([
      c.env.DB.prepare("SELECT * FROM coupons WHERE deleted_at IS NULL ORDER BY created_at DESC").all(),
      c.env.DB.prepare("SELECT id, name FROM product_categories WHERE active = 1 ORDER BY sort_order, name").all(),
      c.env.DB.prepare(`SELECT id, name, category_id, price_minor FROM products
          WHERE deleted_at IS NULL ORDER BY sort_order, name COLLATE NOCASE`).all()
    ]);
    const couponRows = coupons.results ?? [];
    const targets = await targetRows(c.env.DB, couponRows.map((coupon) => coupon.id));
    const byCoupon = new Map;
    for (const target of targets) {
      const list = byCoupon.get(target.coupon_id) ?? [];
      list.push({
        type: target.target_type,
        id: target.target_id,
        name: target.name ?? "—"
      });
      byCoupon.set(target.coupon_id, list);
    }
    return c.json({
      coupons: couponRows.map((coupon) => couponView(coupon, today, byCoupon.get(coupon.id) ?? [])),
      categories: categories.results ?? [],
      products: (products.results ?? []).map((product) => ({
        id: product.id,
        name: product.name,
        categoryId: product.category_id,
        priceMinor: product.price_minor
      })),
      currency: {
        symbol: settings.currency_symbol,
        decimals: settings.currency_decimals
      },
      today
    });
  });
  app.post("/api/coupons", async (c) => {
    if (!canManage(c.get("staff")))
      return fail(c, 403, "role", "Only an admin can add coupons.");
    const parsed = parseCoupon(await c.req.json().catch(() => null));
    if (!parsed.ok)
      return fail(c, 400, parsed.code, parsed.message);
    const { values } = parsed;
    const settings = await getSettings(c.env.DB);
    if (!settings)
      return fail(c, 503, "settings", "Settings are missing.");
    if (!await knownTargets(c.env.DB, values.targets))
      return fail(c, 400, "target", "A chosen coupon target no longer exists.");
    const id = crypto.randomUUID();
    const now = nowIso();
    const statements = [
      c.env.DB.prepare(`INSERT INTO coupons
           (id, code, description, scope, discount_type, percent_bp, fixed_minor,
            max_uses, used_count, min_subtotal_minor, min_qty,
            min_devices, stackable, valid_from, valid_to, active, created_by,
            created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).bind(id, values.code, values.description, values.scope, values.discountType, values.percentBp, values.fixedMinor, values.maxUses, values.minSubtotalMinor, values.minQty, values.minDevices, values.stackable, values.validFrom, values.validTo, values.active, c.get("staff").id, now, now)
    ];
    for (const target of values.targets)
      statements.push(c.env.DB.prepare("INSERT INTO coupon_targets (coupon_id, target_type, target_id) VALUES (?, ?, ?)").bind(id, target.type, target.id));
    try {
      await c.env.DB.batch(statements);
    } catch {
      return fail(c, 409, "code_taken", "That coupon code is already used.");
    }
    await audit(c, "coupon.create", "coupons", id, null, {
      code: values.code,
      scope: values.scope,
      discountType: values.discountType,
      percentBp: values.percentBp,
      fixedMinor: values.fixedMinor,
      maxUses: values.maxUses
    });
    const row = await c.env.DB.prepare("SELECT * FROM coupons WHERE id = ?").bind(id).first();
    return c.json({
      coupon: row ? couponView(row, localDate(settings), values.targets.map((target) => ({ type: target.type, id: target.id, name: "—" }))) : null
    }, 201);
  });
  app.patch("/api/coupons/:id", async (c) => {
    if (!canManage(c.get("staff")))
      return fail(c, 403, "role", "Only an admin can edit coupons.");
    const id = c.req.param("id");
    const before = await c.env.DB.prepare("SELECT * FROM coupons WHERE id = ? AND deleted_at IS NULL").bind(id).first();
    if (!before)
      return fail(c, 404, "coupon", "Coupon not found.");
    const parsed = parseCoupon(await c.req.json().catch(() => null));
    if (!parsed.ok)
      return fail(c, 400, parsed.code, parsed.message);
    const { values } = parsed;
    if (!await knownTargets(c.env.DB, values.targets))
      return fail(c, 400, "target", "A chosen coupon target no longer exists.");
    const statements = [
      c.env.DB.prepare(`UPDATE coupons SET code = ?, description = ?, scope = ?, discount_type = ?,
           percent_bp = ?, fixed_minor = ?, max_uses = ?,
           min_subtotal_minor = ?, min_qty = ?, min_devices = ?, stackable = ?,
           valid_from = ?, valid_to = ?, active = ?, updated_at = ?
         WHERE id = ?`).bind(values.code, values.description, values.scope, values.discountType, values.percentBp, values.fixedMinor, values.maxUses, values.minSubtotalMinor, values.minQty, values.minDevices, values.stackable, values.validFrom, values.validTo, values.active, nowIso(), id),
      c.env.DB.prepare("DELETE FROM coupon_targets WHERE coupon_id = ?").bind(id)
    ];
    for (const target of values.targets)
      statements.push(c.env.DB.prepare("INSERT INTO coupon_targets (coupon_id, target_type, target_id) VALUES (?, ?, ?)").bind(id, target.type, target.id));
    try {
      await c.env.DB.batch(statements);
    } catch {
      return fail(c, 409, "code_taken", "That coupon code is already used.");
    }
    await audit(c, "coupon.update", "coupons", id, couponView(before, "1970-01-01", []), {
      code: values.code,
      scope: values.scope,
      discountType: values.discountType,
      percentBp: values.percentBp,
      fixedMinor: values.fixedMinor,
      maxUses: values.maxUses,
      active: Boolean(values.active)
    });
    return c.json({ ok: true });
  });
  app.delete("/api/coupons/:id", async (c) => {
    if (!canManage(c.get("staff")))
      return fail(c, 403, "role", "Only an admin can remove coupons.");
    const id = c.req.param("id");
    const before = await c.env.DB.prepare("SELECT * FROM coupons WHERE id = ? AND deleted_at IS NULL").bind(id).first();
    if (!before)
      return fail(c, 404, "coupon", "Coupon not found.");
    const now = nowIso();
    await c.env.DB.prepare("UPDATE coupons SET deleted_at = ?, active = 0, updated_at = ? WHERE id = ?").bind(now, now, id).run();
    await audit(c, "coupon.delete", "coupons", id, couponView(before, "1970-01-01", []), null);
    return c.json({ removed: true });
  });
  async function sessionCharges(db, sessionId, settings) {
    if (!settings)
      return null;
    const quote = await quoteSession(db, sessionId, settings, "elapsed", undefined, nowIso());
    if (!quote)
      return {
        timeMinor: 0,
        itemsMinor: 0,
        liveDevices: 0
      };
    return {
      timeMinor: quote.timeMinor,
      itemsMinor: quote.itemsMinor,
      liveDevices: quote.devices.length
    };
  }
  const sessionTotalsStatement = (db, sessionId, discountMinor, totals, now) => {
    const total = Math.max(0, totals.timeMinor + totals.itemsMinor - discountMinor + totals.taxMinor);
    return db.prepare(`UPDATE play_sessions SET discount_minor = ?, time_amount_minor = ?,
           total_minor = ?, balance_minor = ?, updated_at = ?
         WHERE id = ?`).bind(discountMinor, totals.timeMinor, total, Math.max(0, total - totals.paidMinor), now, sessionId);
  };
  app.post("/api/sessions/:id/coupon", async (c) => {
    const sessionId = c.req.param("id");
    const session = await c.env.DB.prepare("SELECT id, status, tax_minor, paid_minor FROM play_sessions WHERE id = ?").bind(sessionId).first();
    if (!session)
      return fail(c, 404, "session", "Session not found.");
    if (session.status !== "open")
      return fail(c, 409, "closed", "This session is already closed.");
    const settings = await getSettings(c.env.DB);
    if (!settings)
      return fail(c, 503, "settings", "Settings are missing.");
    const body = await c.req.json().catch(() => null);
    const code = typeof body?.code === "string" ? body.code.trim() : "";
    if (!code)
      return fail(c, 400, "code", "Enter a coupon code.");
    const coupon = await loadCouponByCode(c.env.DB, code);
    if (!coupon)
      return fail(c, 404, "coupon", "That coupon code is unknown.");
    const charges = await sessionCharges(c.env.DB, sessionId, settings);
    if (!charges)
      return fail(c, 503, "settings", "Settings are missing.");
    const evaluation = evaluateSessionCoupon(coupon, charges, localDate(settings));
    if (!evaluation.ok)
      return fail(c, 409, evaluation.error.code, evaluation.error.message);
    const existing = await activeSessionCoupon(c.env.DB, sessionId);
    const now = nowIso();
    const statements = [];
    if (existing) {
      statements.push(c.env.DB.prepare("UPDATE coupon_redemptions SET voided_at = ? WHERE id = ?").bind(now, existing.redemption_id), c.env.DB.prepare(`UPDATE coupons SET used_count = CASE WHEN used_count > 0 THEN used_count - 1 ELSE 0 END,
             updated_at = ? WHERE id = ?`).bind(now, existing.id));
    }
    statements.push(c.env.DB.prepare(`INSERT INTO coupon_redemptions
           (id, coupon_id, session_id, amount_minor, lines_json, redeemed_by, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`).bind(crypto.randomUUID(), coupon.id, sessionId, evaluation.amountMinor, JSON.stringify({
      scope: coupon.scope,
      timeMinor: charges.timeMinor,
      itemsMinor: charges.itemsMinor
    }), c.get("staff").id, now), c.env.DB.prepare("UPDATE coupons SET used_count = used_count + 1, updated_at = ? WHERE id = ?").bind(now, coupon.id), sessionTotalsStatement(c.env.DB, sessionId, evaluation.amountMinor, {
      timeMinor: charges.timeMinor,
      itemsMinor: charges.itemsMinor,
      taxMinor: Number(session.tax_minor ?? 0),
      paidMinor: Number(session.paid_minor ?? 0)
    }, now));
    await c.env.DB.batch(statements);
    await audit(c, "session.coupon", "play_sessions", sessionId, existing ? { code: existing.code } : null, { code: coupon.code, amountMinor: evaluation.amountMinor });
    return c.json({
      coupon: { code: coupon.code, amountMinor: evaluation.amountMinor }
    });
  });
  app.delete("/api/sessions/:id/coupon", async (c) => {
    const sessionId = c.req.param("id");
    const session = await c.env.DB.prepare("SELECT id, status, tax_minor, paid_minor FROM play_sessions WHERE id = ?").bind(sessionId).first();
    if (!session)
      return fail(c, 404, "session", "Session not found.");
    const applied = await activeSessionCoupon(c.env.DB, sessionId);
    if (!applied)
      return fail(c, 404, "coupon", "No coupon is applied to this session.");
    const settings = await getSettings(c.env.DB);
    const charges = await sessionCharges(c.env.DB, sessionId, settings);
    const now = nowIso();
    await c.env.DB.batch([
      c.env.DB.prepare("UPDATE coupon_redemptions SET voided_at = ? WHERE id = ?").bind(now, applied.redemption_id),
      c.env.DB.prepare(`UPDATE coupons SET used_count = CASE WHEN used_count > 0 THEN used_count - 1 ELSE 0 END,
           updated_at = ? WHERE id = ?`).bind(now, applied.id),
      sessionTotalsStatement(c.env.DB, sessionId, 0, {
        timeMinor: charges?.timeMinor ?? 0,
        itemsMinor: charges?.itemsMinor ?? 0,
        taxMinor: Number(session.tax_minor ?? 0),
        paidMinor: Number(session.paid_minor ?? 0)
      }, now)
    ]);
    await audit(c, "session.coupon_remove", "play_sessions", sessionId, { code: applied.code }, null);
    return c.json({ removed: true });
  });
}

// src/worker/approval.ts
var MAX_APPROVAL_ATTEMPTS = 5;
var APPROVAL_LOCK_MINUTES = 15;
async function requireApproval(c, amountMinor, rawSecret) {
  const staff = c.get("staff");
  if (staff.role === "superadmin")
    return { ok: true, approvedBy: staff.id };
  const settings = await getSettings(c.env.DB);
  const threshold = Number(settings?.approval_threshold_minor ?? 0);
  if (threshold <= 0 || amountMinor < threshold)
    return { ok: true, approvedBy: null };
  const secret = typeof rawSecret === "string" ? rawSecret : "";
  if (!secret)
    return {
      ok: false,
      response: fail(c, 403, "approval_required", "This amount needs the owner password to approve it.")
    };
  const db = c.env.DB;
  const state = await db.prepare("SELECT failed_attempts, locked_until FROM approval_attempts WHERE staff_id = ?").bind(staff.id).first();
  const nowMs = Date.now();
  if (state?.locked_until && new Date(state.locked_until).getTime() > nowMs)
    return {
      ok: false,
      response: fail(c, 423, "approval_locked", `Too many wrong owner passwords. Try again in ${APPROVAL_LOCK_MINUTES} minutes.`)
    };
  let attempts = state?.locked_until ? 0 : Number(state?.failed_attempts ?? 0);
  const owners = await db.prepare(`SELECT id, password_hash FROM staff
        WHERE role = 'superadmin' AND status = 'active' AND deleted_at IS NULL`).all();
  for (const owner of owners.results ?? []) {
    if (await verifySecret(secret, owner.password_hash)) {
      if (state)
        await db.prepare("DELETE FROM approval_attempts WHERE staff_id = ?").bind(staff.id).run();
      return { ok: true, approvedBy: owner.id };
    }
  }
  attempts += 1;
  const locked = attempts >= MAX_APPROVAL_ATTEMPTS;
  const lockedUntil = locked ? new Date(nowMs + APPROVAL_LOCK_MINUTES * 60000).toISOString() : null;
  await db.prepare(`INSERT INTO approval_attempts (staff_id, failed_attempts, locked_until, updated_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(staff_id) DO UPDATE SET
         failed_attempts = excluded.failed_attempts,
         locked_until = excluded.locked_until,
         updated_at = excluded.updated_at`).bind(staff.id, attempts, lockedUntil, nowIso()).run();
  if (locked)
    return {
      ok: false,
      response: fail(c, 423, "approval_locked", `Too many wrong owner passwords. Try again in ${APPROVAL_LOCK_MINUTES} minutes.`)
    };
  return {
    ok: false,
    response: fail(c, 403, "approval_invalid", "The owner password is not correct.")
  };
}

// src/worker/range.ts
var DAY_MS = 86400000;
function spanPrevious(from, to, days) {
  return { from: shiftDate(from, -days), to: shiftDate(from, -1) };
}
function monthStart(day) {
  return `${day.slice(0, 7)}-01`;
}
function monthEnd(day) {
  const [year, month] = day.split("-").map(Number);
  const last = new Date(Date.UTC(year, month, 0));
  return last.toISOString().slice(0, 10);
}
function resolveFinanceRange(settings, presetRaw, fromRaw, toRaw) {
  const today = localDate(settings);
  const preset = presetRaw || "month";
  let from = today;
  let to = today;
  let previousFrom = shiftDate(today, -1);
  let previousTo = shiftDate(today, -1);
  let previousDays = 1;
  if (preset === "today") {} else if (preset === "yesterday") {
    from = shiftDate(today, -1);
    to = from;
    previousFrom = shiftDate(today, -2);
    previousTo = previousFrom;
  } else if (preset === "week") {
    from = shiftDate(today, -6);
    to = today;
    previousFrom = shiftDate(from, -7);
    previousTo = shiftDate(from, -1);
    previousDays = 7;
  } else if (preset === "month") {
    from = monthStart(today);
    to = today;
    const previousMonthEnd = shiftDate(from, -1);
    previousFrom = monthStart(previousMonthEnd);
    previousTo = monthEnd(previousMonthEnd);
  } else if (preset === "custom") {
    from = (fromRaw ?? "").trim();
    to = (toRaw ?? "").trim();
    if (!isDate(from) || !isDate(to))
      return { ok: false, message: "Use YYYY-MM-DD dates for a custom range." };
    if (to < from)
      return { ok: false, message: "The end date must be on or after the start date." };
    const days2 = Math.round((dayStart(settings, to).getTime() - dayStart(settings, from).getTime()) / DAY_MS) + 1;
    const before = spanPrevious(from, to, days2);
    previousFrom = before.from;
    previousTo = before.to;
    previousDays = days2;
  } else {
    return { ok: false, message: "Unknown range preset." };
  }
  if (!isDate(from) || !isDate(to))
    return { ok: false, message: "Use YYYY-MM-DD dates." };
  if (to < from)
    return { ok: false, message: "The end date must be on or after the start date." };
  const days = Math.round((dayStart(settings, to).getTime() - dayStart(settings, from).getTime()) / DAY_MS) + 1;
  if (days > 366)
    return { ok: false, message: "Choose a range of a year or less." };
  const prevStart = dayStart(settings, previousFrom);
  const prevEnd = new Date(dayStart(settings, previousTo).getTime() + DAY_MS);
  if (previousDays <= 0)
    previousDays = days;
  return {
    ok: true,
    range: {
      from,
      to,
      fromText: from,
      toText: to,
      days,
      preset,
      startIso: dayStart(settings, from).toISOString(),
      endIso: new Date(dayStart(settings, to).getTime() + DAY_MS).toISOString(),
      previous: {
        from: previousFrom,
        to: previousTo,
        days: previousDays,
        startIso: prevStart.toISOString(),
        endIso: prevEnd.toISOString()
      }
    }
  };
}
function resolveDateBounds(settings, fromRaw, toRaw, defaultDays = 30) {
  const today = localDate(settings);
  const to = (toRaw ?? "").trim() || today;
  const from = (fromRaw ?? "").trim() || shiftDate(to, -(defaultDays - 1));
  if (!isDate(from) || !isDate(to))
    return { ok: false, message: "Use YYYY-MM-DD dates." };
  if (to < from)
    return { ok: false, message: "The end date must be on or after the start date." };
  const days = Math.round((dayStart(settings, to).getTime() - dayStart(settings, from).getTime()) / DAY_MS) + 1;
  if (days > 366)
    return { ok: false, message: "Choose a range of a year or less." };
  return { ok: true, from, to };
}

// src/shared/finance.ts
var COST_SCALE = 1e6;
var SCALE_BIG = BigInt(COST_SCALE);
function roundDiv(numerator, denominator) {
  if (denominator === 0n)
    return 0n;
  const negative = numerator < 0n !== denominator < 0n;
  const absNum = numerator < 0n ? -numerator : numerator;
  const absDen = denominator < 0n ? -denominator : denominator;
  const rounded = (absNum * 2n + absDen) / (absDen * 2n);
  return negative ? -rounded : rounded;
}
function unitCostMicros(packagePriceMinor, unitsPerPackage) {
  if (!Number.isFinite(packagePriceMinor) || !Number.isFinite(unitsPerPackage))
    return 0;
  if (packagePriceMinor < 0 || unitsPerPackage <= 0)
    return 0;
  const price = BigInt(Math.round(packagePriceMinor));
  const units = BigInt(Math.round(unitsPerPackage));
  if (units <= 0n)
    return 0;
  return Number(roundDiv(price * SCALE_BIG, units));
}
function microsToMinor(qty, costMicros) {
  if (!Number.isFinite(qty) || !Number.isFinite(costMicros))
    return 0;
  if (qty === 0 || costMicros === 0)
    return 0;
  const product = BigInt(Math.round(qty)) * BigInt(Math.round(costMicros));
  return Number(roundDiv(product, SCALE_BIG));
}
function weightedAverageMicros(oldQty, oldAvgMicros, addQty, addCostMicros) {
  if (addQty <= 0)
    return oldAvgMicros;
  if (oldQty <= 0)
    return addCostMicros;
  const totalQty = BigInt(Math.round(oldQty + addQty));
  if (totalQty <= 0n)
    return addCostMicros;
  const oldValue = BigInt(Math.round(oldQty)) * BigInt(Math.round(oldAvgMicros));
  const addValue = BigInt(Math.round(addQty)) * BigInt(Math.round(addCostMicros));
  return Number(roundDiv(oldValue + addValue, totalQty));
}
function removedAverageMicros(oldQty, oldAvgMicros, removeQty, removeCostMicros) {
  const remaining = oldQty - removeQty;
  if (remaining <= 0)
    return 0;
  const oldValue = BigInt(Math.round(oldQty)) * BigInt(Math.round(oldAvgMicros));
  const outValue = BigInt(Math.round(removeQty)) * BigInt(Math.round(removeCostMicros));
  const next = roundDiv(oldValue - outValue, BigInt(Math.round(remaining)));
  return Number(next < 0n ? 0n : next);
}
function profitPerUnitMinor(sellingPriceMinor, costMicros) {
  const priceMicros = BigInt(Math.round(sellingPriceMinor)) * SCALE_BIG;
  return Number(roundDiv(priceMicros - BigInt(Math.round(costMicros)), SCALE_BIG));
}
function marginBp(sellingPriceMinor, costMicros) {
  if (!Number.isFinite(sellingPriceMinor) || sellingPriceMinor <= 0)
    return null;
  const priceMicros = BigInt(Math.round(sellingPriceMinor)) * SCALE_BIG;
  const profitMicros = priceMicros - BigInt(Math.round(costMicros));
  return Number(roundDiv(profitMicros * 10000n, priceMicros));
}
function inventoryValueMinor(qty, avgCostMicros) {
  return microsToMinor(qty, avgCostMicros);
}
function changeBp(current, previous) {
  if (!Number.isFinite(current) || !Number.isFinite(previous) || previous === 0)
    return null;
  return Number(roundDiv(BigInt(Math.round(current - previous)) * 10000n, BigInt(Math.round(Math.abs(previous)))));
}

// src/worker/inventory.ts
var MAX_PRICE_MINOR = 1e8;
var MAX_UNITS_PER_PACKAGE = 1e5;
var MAX_PACKAGES = 1e5;
var MAX_TOTAL_UNITS = 1e7;
function isCafeCategoryKind(kind) {
  return !kind || kind === "cafe" || kind === "snack";
}
function isCafeProductName(name) {
  return !/(ساعة|ساعات)|\(\s*hours?\s*\)/i.test(name);
}
function isCafeStockProduct(product) {
  return isCafeCategoryKind(product.category_kind) && isCafeProductName(product.name);
}
async function loadStockProduct(db, id) {
  return db.prepare(`SELECT p.id, p.name, p.deleted_at, p.price_minor, p.cost_minor, p.track_stock, p.stock_qty,
              p.avg_cost_micros, p.last_cost_micros, p.low_stock_level, c.kind AS category_kind
         FROM products p
         LEFT JOIN product_categories c ON c.id = p.category_id
        WHERE p.id = ?`).bind(id).first();
}
function movementInsert(db, m) {
  return db.prepare(`INSERT INTO inventory_movements
         (id, product_id, kind, qty_delta, unit_cost_micros, value_delta_minor, qty_after,
          stock_qty_before, avg_cost_before_micros, avg_cost_after_micros, ref_type, ref_id,
          note, actor_id, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).bind(m.id, m.productId, m.kind, m.qtyDelta, m.unitCostMicros, m.valueDeltaMinor, m.qtyAfter, m.stockBefore, m.avgBeforeMicros, m.avgAfterMicros, m.refType, m.refId, m.note, m.actorId, m.at);
}
async function takeStockForSale(db, args) {
  const product = await loadStockProduct(db, args.productId);
  if (!product)
    return { ok: false, code: "product" };
  const at = args.at ?? nowIso();
  if (!Number(product.track_stock)) {
    const unitCost2 = Math.round(Number(product.cost_minor ?? 0)) * COST_SCALE;
    return {
      ok: true,
      stockTaken: false,
      unitCostMicros: unitCost2,
      cogsMinor: microsToMinor(args.qty, unitCost2),
      statement: null,
      compensate: null
    };
  }
  const updated = await db.prepare(`UPDATE products SET stock_qty = stock_qty - ?, updated_at = ?
        WHERE id = ? AND track_stock = 1 AND stock_qty >= ?`).bind(args.qty, at, product.id, args.qty).run();
  if (!updated.meta.changes) {
    const fresh2 = await loadStockProduct(db, product.id);
    return { ok: false, code: "out_of_stock", available: Number(fresh2?.stock_qty ?? 0) };
  }
  const fresh = await loadStockProduct(db, product.id);
  const after = Number(fresh?.stock_qty ?? 0);
  const before = after + args.qty;
  const unitCost = Number(fresh?.avg_cost_micros ?? product.avg_cost_micros ?? 0);
  const cogs = microsToMinor(args.qty, unitCost);
  const movementId = crypto.randomUUID();
  const statement = movementInsert(db, {
    id: movementId,
    productId: product.id,
    kind: "sale",
    qtyDelta: -args.qty,
    unitCostMicros: unitCost,
    valueDeltaMinor: -cogs,
    qtyAfter: after,
    stockBefore: before,
    avgBeforeMicros: unitCost,
    avgAfterMicros: unitCost,
    refType: args.refType,
    refId: args.refId,
    note: null,
    actorId: args.actorId,
    at
  });
  const compensate = async () => {
    await db.prepare("UPDATE products SET stock_qty = stock_qty + ?, updated_at = ? WHERE id = ?").bind(args.qty, nowIso(), product.id).run();
  };
  return { ok: true, stockTaken: true, unitCostMicros: unitCost, cogsMinor: cogs, statement, compensate };
}
async function returnToStock(db, args) {
  if (args.qty <= 0)
    return { ok: true, skipped: true };
  const at = args.at ?? nowIso();
  for (let attempt = 0;attempt < 4; attempt += 1) {
    const product = await loadStockProduct(db, args.productId);
    if (!product)
      return { ok: false };
    if (!Number(product.track_stock))
      return { ok: true, skipped: true };
    const existing = await db.prepare(`SELECT 1 AS n FROM inventory_movements
          WHERE kind = ? AND ref_type = ? AND ref_id = ? AND product_id = ?`).bind(args.kind, args.refType, args.refId, product.id).first();
    if (existing)
      return { ok: true, skipped: true };
    const oldQty = Number(product.stock_qty);
    const oldAvg = Number(product.avg_cost_micros);
    const newQty = oldQty + args.qty;
    const newAvg = weightedAverageMicros(oldQty, oldAvg, args.qty, args.unitCostMicros);
    const value = microsToMinor(args.qty, args.unitCostMicros);
    const movementId = crypto.randomUUID();
    try {
      const results = await db.batch([
        movementInsert(db, {
          id: movementId,
          productId: product.id,
          kind: args.kind,
          qtyDelta: args.qty,
          unitCostMicros: args.unitCostMicros,
          valueDeltaMinor: value,
          qtyAfter: newQty,
          stockBefore: oldQty,
          avgBeforeMicros: oldAvg,
          avgAfterMicros: newAvg,
          refType: args.refType,
          refId: args.refId,
          note: args.note ?? null,
          actorId: args.actorId,
          at
        }),
        db.prepare(`UPDATE products SET stock_qty = ?, avg_cost_micros = ?, updated_at = ?
              WHERE id = ? AND stock_qty = ? AND avg_cost_micros = ?`).bind(newQty, newAvg, at, product.id, oldQty, oldAvg)
      ]);
      if (results[1]?.meta.changes === 1)
        return { ok: true };
      await db.prepare("DELETE FROM inventory_movements WHERE id = ?").bind(movementId).run();
    } catch (error) {
      if (/unique|duplicate/i.test(String(error)))
        return { ok: true, skipped: true };
      console.error("stock return failed", error);
      return { ok: false };
    }
  }
  return { ok: false };
}
async function returnStockForOrderItem(db, item, kind, actorId, note, at) {
  if (!item.product_id || !Number(item.stock_taken))
    return { ok: true };
  return returnToStock(db, {
    productId: item.product_id,
    qty: Number(item.qty),
    unitCostMicros: Number(item.unit_cost_micros ?? 0),
    kind,
    refType: "order_item",
    refId: item.id,
    actorId,
    note: note ?? null,
    at
  });
}
var purchaseView = (row) => ({
  id: row.id,
  productId: row.product_id,
  productName: row.product_name ?? "",
  supplier: row.supplier,
  packagePriceMinor: row.package_price_minor,
  unitsPerPackage: row.units_per_package,
  packages: row.packages,
  totalUnits: row.total_units,
  totalCostMinor: row.total_cost_minor,
  unitCostMicros: row.unit_cost_micros,
  purchaseDate: row.purchase_date,
  expirationDate: row.expiration_date,
  notes: row.notes,
  createdBy: row.created_by_name ?? "",
  createdAt: row.created_at,
  voidedAt: row.voided_at,
  voidedBy: row.voided_by,
  voidReason: row.void_reason
});
var PURCHASE_SELECT = `SELECT ip.id, ip.product_id, p.name AS product_name, ip.supplier,
       ip.package_price_minor, ip.units_per_package, ip.packages, ip.total_units,
       ip.total_cost_minor, ip.unit_cost_micros, ip.purchase_date, ip.expiration_date,
       ip.notes, ip.external_ref, ip.created_by, s.full_name AS created_by_name,
       ip.created_at, ip.voided_at, ip.voided_by, ip.void_reason
  FROM inventory_purchases ip
  LEFT JOIN products p ON p.id = ip.product_id
  LEFT JOIN staff s ON s.id = ip.created_by`;
async function listPurchases(db, filters = {}) {
  const where = [];
  const binds = [];
  if (!filters.includeVoided)
    where.push("ip.voided_at IS NULL");
  if (filters.productId) {
    where.push("ip.product_id = ?");
    binds.push(filters.productId);
  }
  if (filters.from) {
    where.push("ip.purchase_date >= ?");
    binds.push(filters.from);
  }
  if (filters.to) {
    where.push("ip.purchase_date <= ?");
    binds.push(filters.to);
  }
  const limit = Math.min(Math.max(1, filters.limit ?? 500), 2000);
  const rows = await db.prepare(`${PURCHASE_SELECT}
       ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
       ORDER BY ip.purchase_date DESC, ip.created_at DESC
       LIMIT ${limit}`).bind(...binds).all();
  return (rows.results ?? []).map(purchaseView);
}
async function purchaseById(db, id) {
  return db.prepare(`${PURCHASE_SELECT} WHERE ip.id = ?`).bind(id).first();
}
async function loadInventoryItems(db, range) {
  const [productsResult, salesResult, purchasesResult] = await Promise.all([
    db.prepare(`SELECT p.id, p.name, p.sku, p.category_id, c.name AS category, c.kind AS category_kind,
                p.price_minor, p.cost_minor, p.available, p.track_stock, p.stock_qty,
                p.avg_cost_micros, p.last_cost_micros, p.low_stock_level
           FROM products p
           LEFT JOIN product_categories c ON c.id = p.category_id
          WHERE p.deleted_at IS NULL
          ORDER BY p.sort_order, p.name COLLATE NOCASE`).all(),
    db.prepare(`SELECT oi.product_id,
                COALESCE(SUM(oi.qty), 0) AS qty,
                COALESCE(SUM(oi.line_total_minor), 0) AS revenue,
                COALESCE(SUM(oi.cogs_minor), 0) AS cogs
           FROM order_items oi
           JOIN orders o ON o.id = oi.order_id
           JOIN receipts r
             ON (r.order_id = o.id OR (r.session_id IS NOT NULL AND r.session_id = o.session_id))
          WHERE oi.status = 'active' AND o.status = 'settled'
            AND r.voided_at IS NULL AND r.kind IN ('session','order')
            AND r.issued_at >= ? AND r.issued_at < ?
            AND oi.product_id IS NOT NULL
          GROUP BY oi.product_id`).bind(range.startIso, range.endIso).all(),
    db.prepare(`SELECT product_id, unit_cost_micros, purchase_date, created_at
           FROM inventory_purchases
          WHERE voided_at IS NULL
          ORDER BY product_id, created_at DESC, purchase_date DESC`).all()
  ]);
  const salesByProduct = new Map((salesResult.results ?? []).map((row) => [
    row.product_id,
    { qty: Number(row.qty), revenue: Number(row.revenue), cogs: Number(row.cogs) }
  ]));
  const costHistory = new Map;
  for (const row of purchasesResult.results ?? []) {
    const entry = costHistory.get(row.product_id);
    if (!entry) {
      costHistory.set(row.product_id, {
        latest: Number(row.unit_cost_micros),
        previous: 0,
        count: 1,
        lastDate: row.purchase_date
      });
    } else {
      entry.count += 1;
      if (entry.count === 2)
        entry.previous = Number(row.unit_cost_micros);
    }
  }
  return (productsResult.results ?? []).filter((product) => isCafeStockProduct({ name: product.name, category_kind: product.category_kind })).map((product) => {
    const tracked = Boolean(product.track_stock);
    const avgCost = Number(product.avg_cost_micros ?? 0);
    const legacyCost = Math.round(Number(product.cost_minor ?? 0)) * COST_SCALE;
    const unitCost = tracked ? avgCost : legacyCost;
    const stockQty = tracked ? Number(product.stock_qty) : 0;
    const sales = salesByProduct.get(product.id) ?? { qty: 0, revenue: 0, cogs: 0 };
    const history = costHistory.get(product.id);
    const latestCost = history ? history.latest : tracked ? Number(product.last_cost_micros ?? 0) : null;
    const previousCost = history && history.count >= 2 ? history.previous : null;
    const costShift = latestCost !== null && previousCost !== null && previousCost > 0 ? changeBp(latestCost, previousCost) : null;
    return {
      id: product.id,
      name: product.name,
      sku: product.sku,
      categoryId: product.category_id,
      category: product.category ?? "",
      categoryKind: product.category_kind ?? "",
      priceMinor: Number(product.price_minor),
      available: Boolean(product.available),
      costMinor: product.cost_minor === null ? null : Number(product.cost_minor),
      trackStock: tracked,
      stockQty,
      avgCostMicros: avgCost,
      lastCostMicros: Number(product.last_cost_micros ?? 0),
      unitCostMicros: unitCost,
      unitCostMinor: microsToMinor(1, unitCost),
      inventoryValueMinor: tracked ? inventoryValueMinor(stockQty, avgCost) : 0,
      lowStockLevel: Number(product.low_stock_level ?? 0),
      profitPerUnitMinor: profitPerUnitMinor(Number(product.price_minor), unitCost),
      marginBp: marginBp(Number(product.price_minor), unitCost),
      soldQty: sales.qty,
      salesRevenueMinor: sales.revenue,
      cogsMinor: sales.cogs,
      profitMinor: sales.revenue - sales.cogs,
      purchasesCount: history?.count ?? 0,
      lastPurchaseDate: history?.lastDate ?? null,
      latestCostMicros: latestCost,
      previousCostMicros: previousCost,
      costChangeBp: costShift,
      costIncreased: Boolean(costShift !== null && costShift > 0)
    };
  });
}
function registerInventory(app) {
  app.get("/api/finance/inventory", async (c) => {
    if (!canManage(c.get("staff")))
      return fail(c, 403, "role", "Only an admin can read inventory.");
    const settings = await getSettings(c.env.DB);
    if (!settings)
      return fail(c, 503, "settings", "Settings are missing.");
    const fromRaw = c.req.query("from");
    const toRaw = c.req.query("to");
    let bounds;
    if (c.req.query("preset")) {
      const resolved = resolveFinanceRange(settings, c.req.query("preset"), fromRaw, toRaw);
      if (!resolved.ok)
        return fail(c, 400, "range", resolved.message);
      bounds = { from: resolved.range.from, to: resolved.range.to };
    } else {
      const plain = resolveDateBounds(settings, fromRaw, toRaw, 30);
      if (!plain.ok)
        return fail(c, 400, "range", plain.message);
      bounds = { from: plain.from, to: plain.to };
    }
    const start = dayStart(settings, bounds.from).toISOString();
    const end = new Date(dayStart(settings, bounds.to).getTime() + 86400000).toISOString();
    const [items, purchases, movements] = await Promise.all([
      loadInventoryItems(c.env.DB, { startIso: start, endIso: end }),
      listPurchases(c.env.DB, { includeVoided: true, limit: 300 }),
      c.env.DB.prepare(`SELECT m.id, m.product_id, p.name AS product_name, m.kind, m.qty_delta,
                m.unit_cost_micros, m.value_delta_minor, m.qty_after, m.stock_qty_before,
                m.avg_cost_before_micros, m.avg_cost_after_micros, m.ref_type, m.ref_id,
                m.note, s.full_name AS actor_name, m.created_at
           FROM inventory_movements m
           LEFT JOIN products p ON p.id = m.product_id
           LEFT JOIN staff s ON s.id = m.actor_id
          WHERE m.created_at >= ? AND m.created_at < ?
          ORDER BY m.created_at DESC
          LIMIT 200`).bind(start, end).all()
    ]);
    const tracked = items.filter((item) => item.trackStock);
    return c.json({
      range: { from: bounds.from, to: bounds.to },
      today: new Intl.DateTimeFormat("en-CA", {
        timeZone: settings.timezone,
        year: "numeric",
        month: "2-digit",
        day: "2-digit"
      }).format(new Date),
      currency: { symbol: settings.currency_symbol, decimals: settings.currency_decimals },
      items,
      purchases,
      movements: (movements.results ?? []).map((row) => ({
        id: row.id,
        productId: row.product_id,
        productName: row.product_name ?? "",
        kind: row.kind,
        qtyDelta: Number(row.qty_delta),
        unitCostMicros: Number(row.unit_cost_micros),
        valueDeltaMinor: Number(row.value_delta_minor),
        qtyAfter: Number(row.qty_after),
        stockBefore: Number(row.stock_qty_before),
        avgBeforeMicros: Number(row.avg_cost_before_micros),
        avgAfterMicros: Number(row.avg_cost_after_micros),
        refType: row.ref_type,
        refId: row.ref_id,
        note: row.note,
        actorName: row.actor_name,
        createdAt: row.created_at
      })),
      summary: {
        totalItems: items.length,
        trackedItems: tracked.length,
        totalStockUnits: tracked.reduce((sum, item) => sum + item.stockQty, 0),
        inventoryValueMinor: tracked.reduce((sum, item) => sum + item.inventoryValueMinor, 0),
        lowStock: tracked.filter((item) => item.stockQty > 0 && item.stockQty <= item.lowStockLevel).length,
        outOfStock: tracked.filter((item) => item.stockQty <= 0).length
      }
    });
  });
  app.get("/api/finance/inventory/purchases", async (c) => {
    if (!canManage(c.get("staff")))
      return fail(c, 403, "role", "Only an admin can read purchases.");
    const settings = await getSettings(c.env.DB);
    if (!settings)
      return fail(c, 503, "settings", "Settings are missing.");
    const productId = (c.req.query("productId") ?? "").trim() || undefined;
    const from = (c.req.query("from") ?? "").trim() || undefined;
    const to = (c.req.query("to") ?? "").trim() || undefined;
    if (from && !isDate(from) || to && !isDate(to))
      return fail(c, 400, "date", "Use YYYY-MM-DD dates.");
    const purchases = await listPurchases(c.env.DB, {
      productId,
      from,
      to,
      includeVoided: c.req.query("voided") === "1",
      limit: 1000
    });
    const totalCostMinor = purchases.filter((purchase) => !purchase.voidedAt).reduce((sum, purchase) => sum + purchase.totalCostMinor, 0);
    return c.json({
      purchases,
      totals: { count: purchases.filter((purchase) => !purchase.voidedAt).length, totalCostMinor },
      currency: { symbol: settings.currency_symbol, decimals: settings.currency_decimals }
    });
  });
  app.post("/api/finance/inventory/purchases", async (c) => {
    const staff = c.get("staff");
    if (!canManage(staff))
      return fail(c, 403, "role", "Only an admin can record purchases.");
    const settings = await getSettings(c.env.DB);
    if (!settings)
      return fail(c, 503, "settings", "Settings are missing.");
    const body = await c.req.json().catch(() => null);
    if (!body)
      return fail(c, 400, "body", "Send the purchase details.");
    const productId = typeof body.productId === "string" ? body.productId : "";
    const packagePriceMinor = Number(body.packagePriceMinor);
    const unitsPerPackage = Number(body.unitsPerPackage);
    const packages = Number(body.packages);
    const supplier = typeof body.supplier === "string" && body.supplier.trim() ? body.supplier.trim().slice(0, 120) : null;
    const purchaseDate = typeof body.purchaseDate === "string" ? body.purchaseDate.trim() : "";
    const expirationDate = typeof body.expirationDate === "string" && body.expirationDate.trim() ? body.expirationDate.trim() : null;
    const notes = typeof body.notes === "string" && body.notes.trim() ? body.notes.trim().slice(0, 500) : null;
    const externalRef = typeof body.externalRef === "string" && body.externalRef.trim() ? body.externalRef.trim().slice(0, 64) : null;
    if (!productId)
      return fail(c, 400, "product", "Pick the item.");
    if (!Number.isInteger(packagePriceMinor) || packagePriceMinor < 0 || packagePriceMinor > MAX_PRICE_MINOR)
      return fail(c, 400, "price", "Enter a valid package price.");
    if (!Number.isInteger(unitsPerPackage) || unitsPerPackage < 1 || unitsPerPackage > MAX_UNITS_PER_PACKAGE)
      return fail(c, 400, "units_per_package", "Units per package must be a whole number from 1.");
    if (!Number.isInteger(packages) || packages < 1 || packages > MAX_PACKAGES)
      return fail(c, 400, "packages", "Packages must be a whole number from 1.");
    if (unitsPerPackage * packages > MAX_TOTAL_UNITS)
      return fail(c, 400, "packages", "The total units are too large.");
    if (!isDate(purchaseDate))
      return fail(c, 400, "date", "Use YYYY-MM-DD for the purchase date.");
    if (expirationDate && !isDate(expirationDate))
      return fail(c, 400, "date", "Use YYYY-MM-DD for the expiration date.");
    if (expirationDate && expirationDate < purchaseDate)
      return fail(c, 400, "date", "The expiration date cannot be before the purchase date.");
    if (externalRef) {
      const existingRef = await c.env.DB.prepare("SELECT id FROM inventory_purchases WHERE external_ref = ?").bind(externalRef).first();
      if (existingRef) {
        const existing = await purchaseById(c.env.DB, existingRef.id);
        return c.json({ purchase: existing ? purchaseView(existing) : null, duplicate: true }, 200);
      }
    }
    const product = await loadStockProduct(c.env.DB, productId);
    if (!product || product.deleted_at)
      return fail(c, 404, "product", "Menu item not found.");
    if (!isCafeStockProduct(product))
      return fail(c, 400, "cafe_item", "Pick a café item, not a device or service.");
    const unitCost = unitCostMicros(packagePriceMinor, unitsPerPackage);
    const totalUnits = unitsPerPackage * packages;
    const totalCostMinor = packagePriceMinor * packages;
    const purchaseId = crypto.randomUUID();
    const now = nowIso();
    for (let attempt = 0;attempt < 5; attempt += 1) {
      const current = await loadStockProduct(c.env.DB, productId);
      if (!current)
        return fail(c, 404, "product", "Menu item not found.");
      const oldQty = Number(current.track_stock) ? Number(current.stock_qty) : 0;
      const oldAvg = Number(current.track_stock) ? Number(current.avg_cost_micros) : 0;
      const newQty = oldQty + totalUnits;
      const newAvg = weightedAverageMicros(oldQty, oldAvg, totalUnits, unitCost);
      const movementId = crypto.randomUUID();
      let results;
      try {
        results = await c.env.DB.batch([
          c.env.DB.prepare(`UPDATE products
                SET track_stock = 1, stock_qty = ?, avg_cost_micros = ?, last_cost_micros = ?,
                    updated_at = ?
              WHERE id = ? AND track_stock = ? AND stock_qty = ? AND avg_cost_micros = ?`).bind(newQty, newAvg, unitCost, now, productId, current.track_stock, current.stock_qty, current.avg_cost_micros),
          c.env.DB.prepare(`INSERT INTO inventory_purchases
               (id, product_id, supplier, package_price_minor, units_per_package, packages,
                total_units, total_cost_minor, unit_cost_micros, purchase_date, expiration_date,
                notes, external_ref, created_by, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).bind(purchaseId, productId, supplier, packagePriceMinor, unitsPerPackage, packages, totalUnits, totalCostMinor, unitCost, purchaseDate, expirationDate, notes, externalRef, staff.id, now),
          movementInsert(c.env.DB, {
            id: movementId,
            productId,
            kind: "purchase",
            qtyDelta: totalUnits,
            unitCostMicros: unitCost,
            valueDeltaMinor: totalCostMinor,
            qtyAfter: newQty,
            stockBefore: oldQty,
            avgBeforeMicros: oldAvg,
            avgAfterMicros: newAvg,
            refType: "purchase",
            refId: purchaseId,
            note: supplier ? `مورد: ${supplier}` : null,
            actorId: staff.id,
            at: now
          })
        ]);
      } catch (error) {
        if (/unique|duplicate/i.test(String(error))) {
          if (externalRef) {
            const existingRef = await c.env.DB.prepare("SELECT id FROM inventory_purchases WHERE external_ref = ?").bind(externalRef).first();
            if (existingRef) {
              const existing = await purchaseById(c.env.DB, existingRef.id);
              return c.json({ purchase: existing ? purchaseView(existing) : null, duplicate: true }, 200);
            }
          }
          console.error("purchase insert failed", error);
          return fail(c, 409, "purchase", "Could not save the purchase. Please retry.");
        }
        console.error("purchase failed", error);
        return fail(c, 409, "purchase", "Could not save the purchase. Please retry.");
      }
      if (results[0]?.meta.changes === 1) {
        const saved = await purchaseById(c.env.DB, purchaseId);
        await audit(c, "inventory.purchase", "inventory_purchases", purchaseId, null, {
          productId,
          productName: product.name,
          supplier,
          packagePriceMinor,
          unitsPerPackage,
          packages,
          totalUnits,
          totalCostMinor,
          unitCostMicros: unitCost,
          purchaseDate,
          expirationDate,
          stockBefore: oldQty,
          stockAfter: newQty,
          weightedCostBeforeMicros: oldAvg,
          weightedCostAfterMicros: newAvg
        });
        return c.json({
          purchase: saved ? purchaseView(saved) : null,
          product: {
            id: productId,
            stockQty: newQty,
            avgCostMicros: newAvg,
            lastCostMicros: unitCost,
            trackStock: true
          }
        }, 201);
      }
      await c.env.DB.batch([
        c.env.DB.prepare("DELETE FROM inventory_movements WHERE id = ?").bind(movementId),
        c.env.DB.prepare("DELETE FROM inventory_purchases WHERE id = ?").bind(purchaseId)
      ]);
    }
    return fail(c, 409, "purchase", "Stock changed while saving. Please retry.");
  });
  app.delete("/api/finance/inventory/purchases/:id", async (c) => {
    const staff = c.get("staff");
    if (staff.role !== "superadmin")
      return fail(c, 403, "role", "Only the owner can void a purchase.");
    const id = c.req.param("id");
    const body = await c.req.json().catch(() => null);
    const reason = typeof body?.reason === "string" && body.reason.trim() ? body.reason.trim().slice(0, 200) : null;
    const purchase = await purchaseById(c.env.DB, id);
    if (!purchase)
      return fail(c, 404, "purchase", "Purchase not found.");
    if (purchase.voided_at)
      return fail(c, 409, "purchase_void", "This purchase is already void.");
    const product = await loadStockProduct(c.env.DB, purchase.product_id);
    if (!product)
      return fail(c, 404, "product", "Menu item not found.");
    if (!Number(product.track_stock) || Number(product.stock_qty) < purchase.total_units)
      return fail(c, 409, "purchase_used", "Some units of this purchase were already sold or adjusted. Use a stock adjustment instead.");
    const now = nowIso();
    for (let attempt = 0;attempt < 5; attempt += 1) {
      const current = await loadStockProduct(c.env.DB, purchase.product_id);
      if (!current)
        return fail(c, 404, "product", "Menu item not found.");
      const oldQty = Number(current.stock_qty);
      const oldAvg = Number(current.avg_cost_micros);
      if (oldQty < purchase.total_units)
        return fail(c, 409, "purchase_used", "Some units of this purchase were already sold or adjusted. Use a stock adjustment instead.");
      const newQty = oldQty - purchase.total_units;
      const newAvg = newQty > 0 ? removedAverageMicros(oldQty, oldAvg, purchase.total_units, purchase.unit_cost_micros) : 0;
      const movementId = crypto.randomUUID();
      const results = await c.env.DB.batch([
        c.env.DB.prepare(`UPDATE products SET stock_qty = ?, avg_cost_micros = ?, updated_at = ?
            WHERE id = ? AND stock_qty = ? AND avg_cost_micros = ?`).bind(newQty, newAvg, now, current.id, oldQty, oldAvg),
        c.env.DB.prepare(`UPDATE inventory_purchases SET voided_at = ?, voided_by = ?, void_reason = ?
            WHERE id = ? AND voided_at IS NULL`).bind(now, staff.id, reason, id),
        movementInsert(c.env.DB, {
          id: movementId,
          productId: current.id,
          kind: "purchase_void",
          qtyDelta: -purchase.total_units,
          unitCostMicros: purchase.unit_cost_micros,
          valueDeltaMinor: -purchase.total_cost_minor,
          qtyAfter: newQty,
          stockBefore: oldQty,
          avgBeforeMicros: oldAvg,
          avgAfterMicros: newAvg,
          refType: "purchase",
          refId: id,
          note: reason,
          actorId: staff.id,
          at: now
        })
      ]);
      if (results[0]?.meta.changes === 1) {
        await audit(c, "inventory.purchase_void", "inventory_purchases", id, { purchase: purchaseView(purchase), stockQty: oldQty, avgCostMicros: oldAvg }, {
          voidReason: reason,
          stockQty: newQty,
          avgCostMicros: newAvg,
          productName: product.name
        });
        return c.json({ voided: true, product: { id: current.id, stockQty: newQty, avgCostMicros: newAvg } });
      }
      await c.env.DB.batch([
        c.env.DB.prepare("DELETE FROM inventory_movements WHERE id = ?").bind(movementId),
        c.env.DB.prepare("UPDATE inventory_purchases SET voided_at = NULL, voided_by = NULL, void_reason = NULL WHERE id = ?").bind(id)
      ]);
    }
    return fail(c, 409, "purchase", "Stock changed while voiding. Please retry.");
  });
  app.post("/api/finance/inventory/adjust", async (c) => {
    const staff = c.get("staff");
    if (!canManage(staff))
      return fail(c, 403, "role", "Only an admin can adjust stock.");
    const body = await c.req.json().catch(() => null);
    const productId = typeof body?.productId === "string" ? body.productId : "";
    const deltaQty = Number(body?.deltaQty);
    const reason = typeof body?.reason === "string" ? body.reason.trim() : "";
    const note = typeof body?.note === "string" && body.note.trim() ? body.note.trim().slice(0, 300) : null;
    if (!productId)
      return fail(c, 400, "product", "Pick the item.");
    if (!Number.isInteger(deltaQty) || deltaQty === 0 || Math.abs(deltaQty) > 1e6)
      return fail(c, 400, "qty", "Enter a non-zero whole quantity.");
    if (reason.length < 2 || reason.length > 120)
      return fail(c, 400, "reason", "Enter why the stock is adjusted.");
    let costInputMicros = null;
    if (body?.unitCostMinor !== undefined && body?.unitCostMinor !== null && body?.unitCostMinor !== "") {
      const costMinor = Number(body.unitCostMinor);
      if (!Number.isInteger(costMinor) || costMinor < 0 || costMinor > MAX_PRICE_MINOR)
        return fail(c, 400, "cost", "Enter a valid unit cost.");
      costInputMicros = costMinor * COST_SCALE;
    }
    const product = await loadStockProduct(c.env.DB, productId);
    if (!product || product.deleted_at)
      return fail(c, 404, "product", "Menu item not found.");
    if (!isCafeStockProduct(product))
      return fail(c, 400, "cafe_item", "Pick a café item, not a device or service.");
    const now = nowIso();
    const tracked = Boolean(product.track_stock);
    if (deltaQty < 0) {
      const take = -deltaQty;
      if (!tracked || Number(product.stock_qty) < take)
        return fail(c, 409, "insufficient_stock", "The stock is smaller than the quantity to remove.");
    }
    for (let attempt = 0;attempt < 5; attempt += 1) {
      const current = await loadStockProduct(c.env.DB, productId);
      if (!current)
        return fail(c, 404, "product", "Menu item not found.");
      const oldQty = Number(current.track_stock) ? Number(current.stock_qty) : 0;
      const oldAvg = Number(current.track_stock) ? Number(current.avg_cost_micros) : 0;
      if (deltaQty < 0 && oldQty < -deltaQty)
        return fail(c, 409, "insufficient_stock", "The stock is smaller than the quantity to remove.");
      let newQty;
      let newAvg;
      let unitCost;
      let valueDelta;
      if (deltaQty > 0) {
        const fallback = oldAvg > 0 ? oldAvg : Number(current.last_cost_micros ?? 0);
        const legacy = Math.round(Number(current.cost_minor ?? 0)) * COST_SCALE;
        unitCost = costInputMicros ?? (fallback > 0 ? fallback : legacy);
        newQty = oldQty + deltaQty;
        newAvg = weightedAverageMicros(oldQty, oldAvg, deltaQty, unitCost);
        valueDelta = microsToMinor(deltaQty, unitCost);
      } else {
        const take = -deltaQty;
        unitCost = oldAvg;
        newQty = oldQty - take;
        newAvg = newQty > 0 ? oldAvg : 0;
        valueDelta = -microsToMinor(take, oldAvg);
      }
      const movementId = crypto.randomUUID();
      const results = await c.env.DB.batch([
        c.env.DB.prepare(`UPDATE products
              SET track_stock = 1, stock_qty = ?, avg_cost_micros = ?,
                  last_cost_micros = CASE WHEN ? > 0 THEN ? ELSE last_cost_micros END,
                  updated_at = ?
            WHERE id = ? AND track_stock = ? AND stock_qty = ? AND avg_cost_micros = ?`).bind(newQty, newAvg, deltaQty > 0 && costInputMicros !== null ? 1 : 0, unitCost, now, productId, current.track_stock, current.stock_qty, current.avg_cost_micros),
        movementInsert(c.env.DB, {
          id: movementId,
          productId,
          kind: "adjustment",
          qtyDelta: deltaQty,
          unitCostMicros: unitCost,
          valueDeltaMinor: valueDelta,
          qtyAfter: newQty,
          stockBefore: oldQty,
          avgBeforeMicros: oldAvg,
          avgAfterMicros: newAvg,
          refType: "adjustment",
          refId: movementId,
          note: note ? `${reason} — ${note}` : reason,
          actorId: staff.id,
          at: now
        })
      ]);
      if (results[0]?.meta.changes === 1) {
        await audit(c, "inventory.adjust", "products", productId, { stockQty: current.track_stock ? current.stock_qty : 0, avgCostMicros: oldAvg }, {
          productName: product.name,
          deltaQty,
          reason,
          note,
          stockQty: newQty,
          avgCostMicros: newAvg,
          unitCostMicros: unitCost,
          valueDeltaMinor: valueDelta
        });
        return c.json({
          product: { id: productId, stockQty: newQty, avgCostMicros: newAvg, trackStock: true }
        });
      }
      await c.env.DB.prepare("DELETE FROM inventory_movements WHERE id = ?").bind(movementId).run();
    }
    return fail(c, 409, "adjust", "Stock changed while adjusting. Please retry.");
  });
  app.patch("/api/finance/products/:id/inventory", async (c) => {
    const staff = c.get("staff");
    if (!canManage(staff))
      return fail(c, 403, "role", "Only an admin can change product costs.");
    const id = c.req.param("id");
    const product = await loadStockProduct(c.env.DB, id);
    if (!product || product.deleted_at)
      return fail(c, 404, "product", "Menu item not found.");
    const body = await c.req.json().catch(() => null);
    if (!body)
      return fail(c, 400, "body", "Send the changes.");
    const next = {
      priceMinor: product.price_minor,
      trackStock: Boolean(product.track_stock),
      lowStockLevel: Number(product.low_stock_level ?? 0)
    };
    if (body.priceMinor !== undefined) {
      const price = Number(body.priceMinor);
      if (!Number.isInteger(price) || price < 0 || price > MAX_PRICE_MINOR)
        return fail(c, 400, "price", "Enter a valid selling price.");
      next.priceMinor = price;
    }
    if (body.lowStockLevel !== undefined) {
      const level = Number(body.lowStockLevel);
      if (!Number.isInteger(level) || level < 0 || level > 1e5)
        return fail(c, 400, "low_stock", "Enter a valid low-stock level.");
      next.lowStockLevel = level;
    }
    if (body.trackStock !== undefined)
      next.trackStock = Boolean(body.trackStock);
    const now = nowIso();
    await c.env.DB.prepare(`UPDATE products
          SET price_minor = ?, track_stock = ?, low_stock_level = ?, updated_at = ?
        WHERE id = ?`).bind(next.priceMinor, next.trackStock ? 1 : 0, next.lowStockLevel, now, id).run();
    await audit(c, "product.inventory_update", "products", id, {
      name: product.name,
      priceMinor: product.price_minor,
      trackStock: Boolean(product.track_stock),
      lowStockLevel: Number(product.low_stock_level ?? 0)
    }, { name: product.name, ...next });
    const updated = await loadStockProduct(c.env.DB, id);
    return c.json({
      product: updated ? {
        id: updated.id,
        name: updated.name,
        priceMinor: updated.price_minor,
        trackStock: Boolean(updated.track_stock),
        stockQty: Number(updated.track_stock) ? Number(updated.stock_qty) : 0,
        avgCostMicros: Number(updated.avg_cost_micros),
        lowStockLevel: Number(updated.low_stock_level ?? 0)
      } : null
    });
  });
  app.get("/api/finance/inventory/:productId/history", async (c) => {
    if (!canManage(c.get("staff")))
      return fail(c, 403, "role", "Only an admin can read inventory history.");
    const productId = c.req.param("productId");
    const product = await loadStockProduct(c.env.DB, productId);
    if (!product)
      return fail(c, 404, "product", "Menu item not found.");
    const [purchases, movements] = await Promise.all([
      listPurchases(c.env.DB, { productId, includeVoided: true, limit: 300 }),
      c.env.DB.prepare(`SELECT m.id, m.kind, m.qty_delta, m.unit_cost_micros, m.value_delta_minor, m.qty_after,
                m.avg_cost_before_micros, m.avg_cost_after_micros, m.note, m.created_at,
                s.full_name AS actor_name
           FROM inventory_movements m
           LEFT JOIN staff s ON s.id = m.actor_id
          WHERE m.product_id = ?
          ORDER BY m.created_at DESC
          LIMIT 200`).bind(productId).all()
    ]);
    return c.json({
      product: {
        id: product.id,
        name: product.name,
        priceMinor: product.price_minor,
        trackStock: Boolean(product.track_stock),
        stockQty: Number(product.stock_qty),
        avgCostMicros: Number(product.avg_cost_micros)
      },
      purchases,
      movements: (movements.results ?? []).map((row) => ({
        id: row.id,
        kind: row.kind,
        qtyDelta: Number(row.qty_delta),
        unitCostMicros: Number(row.unit_cost_micros),
        valueDeltaMinor: Number(row.value_delta_minor),
        qtyAfter: Number(row.qty_after),
        avgBeforeMicros: Number(row.avg_cost_before_micros),
        avgAfterMicros: Number(row.avg_cost_after_micros),
        note: row.note,
        actorName: row.actor_name,
        createdAt: row.created_at
      }))
    });
  });
}

// src/worker/sessions.ts
async function recompute(db, sessionId, orderId) {
  const totals = await db.prepare(`SELECT COALESCE(SUM(line_total_minor), 0) AS items
         FROM order_items WHERE order_id = ? AND status = 'active'`).bind(orderId).first();
  const items = Number(totals?.items ?? 0);
  await db.batch([
    db.prepare(`UPDATE orders SET subtotal_minor = ?, item_discount_minor = 0,
           order_discount_minor = 0, tax_minor = 0,
           total_minor = ?, updated_at = ?
         WHERE id = ?`).bind(items, items, nowIso(), orderId),
    db.prepare(`UPDATE play_sessions SET items_amount_minor = ?,
           total_minor = time_amount_minor + ? - discount_minor + tax_minor,
           balance_minor = MAX(0, time_amount_minor + ? - discount_minor + tax_minor - paid_minor),
           updated_at = ?
         WHERE id = ?`).bind(items, items, items, nowIso(), sessionId)
  ]);
  return items;
}
async function openOrder(db, sessionId) {
  const row = await db.prepare(`SELECT id FROM orders WHERE session_id = ? AND status = 'open' LIMIT 1`).bind(sessionId).first();
  return row?.id ?? null;
}
var itemView = (row) => ({
  id: row.id,
  seq: row.seq,
  name: row.name_snapshot,
  category: row.category_snapshot,
  qty: row.qty,
  unitPriceMinor: row.unit_price_minor,
  lineTotalMinor: row.line_total_minor,
  status: row.status,
  voidReason: row.void_reason,
  addedAt: row.created_at
});
function registerStage2(app) {
  app.patch("/api/sessions/:id/customer", async (c) => {
    const session = await c.env.DB.prepare(`SELECT id, status, customer_name, loyalty_customer_id
         FROM play_sessions WHERE id = ?`).bind(c.req.param("id")).first();
    if (!session)
      return fail(c, 404, "session", "Session not found.");
    if (session.status !== "open")
      return fail(c, 409, "closed", "This session is closed; its card is already stamped.");
    const body = await c.req.json().catch(() => null);
    if (!body || typeof body.customerName !== "string")
      return fail(c, 400, "customer_name", "Enter the customer name.");
    const name = body.customerName.trim();
    if (name.length > 80)
      return fail(c, 400, "customer_name", "Keep the customer name under 80 characters.");
    const settings = await getSettings(c.env.DB);
    if (!settings)
      return fail(c, 503, "settings", "Settings are missing.");
    const program = loyaltyProgram(settings);
    const codeGiven = typeof body.loyaltyCode === "string";
    const typedCode = normalizeCard(body.loyaltyCode);
    const detach = body.detachCard === true;
    if ((detach || codeGiven && !typedCode) && !canManage(c.get("staff")))
      return fail(c, 403, "role", "Only an admin or the owner can detach the loyalty card.");
    let customerId = session.loyalty_customer_id;
    let change = "kept";
    if (detach) {
      customerId = null;
      change = "detached";
    } else if (typedCode) {
      if (!program.enabled)
        return fail(c, 409, "loyalty_disabled", "Enable the loyalty program first.");
      const card2 = await loadCustomerByCode(c.env.DB, typedCode);
      if (!card2)
        return fail(c, 404, "loyalty_card", "No loyalty card matches that code.");
      if (card2.status !== "active")
        return fail(c, 409, "loyalty_blocked", "This loyalty card is blocked.");
      change = card2.id === session.loyalty_customer_id ? "kept" : "attached";
      customerId = card2.id;
    } else if (codeGiven) {
      customerId = null;
      change = "detached";
    } else if (customerId) {
      const held = await c.env.DB.prepare("SELECT name FROM loyalty_customers WHERE id = ?").bind(customerId).first();
      const oldName = (session.customer_name ?? "").trim().toLowerCase();
      const heldName = (held?.name ?? "").trim().toLowerCase();
      if (heldName && heldName === oldName && heldName !== name.toLowerCase()) {
        customerId = null;
        change = "detached";
      }
    }
    if (!customerId && !detach && !codeGiven && program.enabled && name) {
      const known = await customerByName(c.env.DB, name);
      if (known) {
        customerId = known.id;
        change = "replaced";
      }
    }
    const updated = await c.env.DB.prepare(`UPDATE play_sessions SET customer_name = ?, loyalty_customer_id = ?,
         updated_at = ? WHERE id = ? AND status = 'open'`).bind(name || null, customerId, nowIso(), session.id).run();
    if (!updated.meta.changes)
      return fail(c, 409, "closed", "This session is closed; its card is already stamped.");
    const card = customerId ? await c.env.DB.prepare("SELECT id, card_code, name FROM loyalty_customers WHERE id = ?").bind(customerId).first() : null;
    await audit(c, "session.customer_update", "play_sessions", session.id, {
      customerName: session.customer_name,
      loyaltyCustomerId: session.loyalty_customer_id
    }, { customerName: name || null, loyaltyCustomerId: customerId, change });
    return c.json({
      session: { id: session.id, customerName: name },
      loyaltyCard: card ? { customerId: card.id, cardCode: card.card_code, customerName: card.name } : null
    });
  });
  app.post("/api/sessions", async (c) => {
    const staff = c.get("staff");
    const body = await c.req.json().catch(() => null);
    const tableId = typeof body?.tableId === "string" && body.tableId ? body.tableId : null;
    const deviceIds = Array.isArray(body?.deviceIds) ? [
      ...new Set(body.deviceIds.filter((id) => typeof id === "string"))
    ] : [];
    const typedName = typeof body?.customerName === "string" ? body.customerName.trim() : "";
    if (typedName.length > 80)
      return fail(c, 400, "customer_name", "Keep the customer name under 80 characters.");
    let table = null;
    if (tableId) {
      table = await c.env.DB.prepare(`SELECT id, name FROM cafe_tables
          WHERE id = ? AND deleted_at IS NULL AND active = 1`).bind(tableId).first();
      if (!table)
        return fail(c, 404, "table", "Table not found or inactive.");
      const live = await c.env.DB.prepare(`SELECT id FROM play_sessions WHERE table_id = ? AND status = 'open'`).bind(tableId).first();
      if (live)
        return fail(c, 409, "session_open", "This table already has a live session.");
    }
    if (!tableId && deviceIds.length === 0)
      return fail(c, 400, "device", "Pick a device or a table to start a session.");
    if (deviceIds.length) {
      const marks = deviceIds.map(() => "?").join(",");
      const available = await c.env.DB.prepare(`SELECT d.id FROM devices d
          WHERE d.id IN (${marks}) AND d.deleted_at IS NULL AND d.status = 'available'
            AND NOT EXISTS (
              SELECT 1 FROM session_devices sd
               WHERE sd.device_id = d.id AND sd.released_at IS NULL
            )`).bind(...deviceIds).all();
      if ((available.results ?? []).length !== deviceIds.length)
        return fail(c, 400, "device", "A chosen device is not available.");
    }
    const settings = await getSettings(c.env.DB);
    if (!settings)
      return fail(c, 503, "settings", "Settings are missing.");
    const rawPlanned = body?.plannedMinutes;
    let plannedMinutes = null;
    if (deviceIds.length && rawPlanned !== undefined && rawPlanned !== null && rawPlanned !== "") {
      const value = Number(rawPlanned);
      if (!Number.isInteger(value) || value < 15 || value > settings.max_session_minutes)
        return fail(c, 400, "planned", `Planned time must be between 15 and ${settings.max_session_minutes} minutes.`);
      plannedMinutes = value;
    }
    const sessionId = crypto.randomUUID();
    const orderId = crypto.randomUUID();
    const now = nowIso();
    const program = loyaltyProgram(settings);
    let bookingId = null;
    let loyaltyCustomerId = null;
    let seatedName = "";
    if (tableId) {
      const seated = await c.env.DB.prepare(`SELECT id, customer_name, loyalty_customer_id FROM bookings
          WHERE table_id = ? AND status = 'seated'
          ORDER BY starts_at DESC LIMIT 1`).bind(tableId).first();
      if (seated) {
        bookingId = seated.id;
        seatedName = seated.customer_name;
        loyaltyCustomerId = seated.loyalty_customer_id;
      }
    }
    const pickedBookingId = typeof body?.bookingId === "string" && body.bookingId ? body.bookingId : null;
    if (pickedBookingId && !bookingId) {
      const picked = await c.env.DB.prepare(`SELECT id, customer_name, loyalty_customer_id, status FROM bookings WHERE id = ?`).bind(pickedBookingId).first();
      if (!picked)
        return fail(c, 404, "booking", "Booking not found.");
      if (picked.status !== "pending" && picked.status !== "confirmed")
        return fail(c, 409, "transition", "That booking is already seated or closed.");
      bookingId = picked.id;
      seatedName = picked.customer_name;
      loyaltyCustomerId = picked.loyalty_customer_id;
    }
    const loyaltyCode = normalizeCard(body?.loyaltyCode);
    if (loyaltyCode) {
      if (!program.enabled)
        return fail(c, 409, "loyalty_disabled", "Enable the loyalty program first.");
      const card = await loadCustomerByCode(c.env.DB, loyaltyCode);
      if (!card)
        return fail(c, 404, "loyalty_card", "No loyalty card matches that code.");
      if (card.status !== "active")
        return fail(c, 409, "loyalty_blocked", "This loyalty card is blocked.");
      loyaltyCustomerId = card.id;
    }
    const queueId = typeof body?.queueId === "string" && body.queueId ? body.queueId : null;
    let queued = null;
    if (queueId) {
      queued = await c.env.DB.prepare(`SELECT id, name, status, loyalty_customer_id FROM queue_entries WHERE id = ?`).bind(queueId).first();
      if (!queued)
        return fail(c, 404, "queue", "Waiting-list entry not found.");
      if (queued.status !== "waiting")
        return fail(c, 409, "queue_seated", "That customer is no longer waiting.");
      if (!loyaltyCode && program.enabled && queued.loyalty_customer_id)
        loyaltyCustomerId = queued.loyalty_customer_id;
    }
    const customerName = queued?.name || seatedName || typedName || null;
    let issuedCard = null;
    if (!loyaltyCode && program.enabled && !loyaltyCustomerId && customerName) {
      const enrol = await findOrCreateCard(c.env.DB, {
        name: customerName,
        createdBy: staff.id
      });
      if (enrol.card)
        loyaltyCustomerId = enrol.card.id;
      if (enrol.created)
        issuedCard = enrol.card;
    }
    const plannedEndAt = plannedMinutes ? new Date(new Date(now).getTime() + plannedMinutes * 60000).toISOString() : null;
    const statements = [
      c.env.DB.prepare(`INSERT INTO play_sessions
           (id, booking_id, table_id, status, started_at, planned_end_at,
            table_rate_minor, loyalty_customer_id, customer_name, opened_by,
            created_at, updated_at)
         VALUES (?, ?, ?, 'open', ?, ?, ?, ?, ?, ?, ?, ?)`).bind(sessionId, bookingId, tableId, now, plannedEndAt, 0, loyaltyCustomerId, customerName, staff.id, now, now),
      await legacyInsert(c.env.DB, "orders", ["id", "session_id", "table_id", "kind", "status", "created_by", "created_at", "updated_at"], [orderId, sessionId, tableId, "session", "open", staff.id, now, now], {
        table_label: table?.name ?? "",
        staff_id: staff.id,
        staff_name: staff.full_name
      })
    ];
    if (queued)
      statements.push(c.env.DB.prepare(`UPDATE queue_entries
              SET status = 'seated', session_id = ?, seated_at = ?, updated_at = ?
            WHERE id = ? AND status = 'waiting'`).bind(sessionId, now, now, queued.id));
    if (pickedBookingId)
      statements.push(c.env.DB.prepare(`UPDATE bookings SET status = 'seated', updated_at = ?
            WHERE id = ? AND status IN ('pending', 'confirmed')`).bind(now, pickedBookingId));
    for (const deviceId of deviceIds)
      statements.push(c.env.DB.prepare(`INSERT INTO session_devices
             (id, session_id, device_id, hourly_rate_minor, added_at, added_by)
           SELECT ?, ?, ?, t.hourly_rate_minor, ?, ?
             FROM devices d JOIN device_types t ON t.id = d.device_type_id
            WHERE d.id = ?`).bind(crypto.randomUUID(), sessionId, deviceId, now, staff.id, deviceId));
    try {
      await c.env.DB.batch(statements);
    } catch (error) {
      if (/UNIQUE constraint/i.test(String(error)))
        return fail(c, 409, "session_open", "This table or device is already in a live session.");
      console.error("session start failed", error);
      return fail(c, 500, "server", "The session could not be started. Please try again.");
    }
    await audit(c, "session.start", "play_sessions", sessionId, null, {
      tableId,
      bookingId,
      customerName,
      deviceIds,
      loyalty: loyaltyCustomerId ? { customerId: loyaltyCustomerId, cardCode: loyaltyCode || null } : null,
      issuedCard: issuedCard ? {
        customerId: issuedCard.id,
        cardCode: issuedCard.card_code,
        name: issuedCard.name
      } : null,
      queue: queued ? { id: queued.id, name: queued.name } : null
    });
    if (queued)
      await audit(c, "queue.seat", "queue_entries", queued.id, { status: "waiting" }, { status: "seated", sessionId });
    return c.json({ session: { id: sessionId } }, 201);
  });
  app.get("/api/sessions/:id", async (c) => {
    const id = c.req.param("id");
    const row = await c.env.DB.prepare(`SELECT ps.*, ct.name AS table_name, s.full_name AS staff_name,
              lc.card_code AS loyalty_card_code, lc.name AS loyalty_customer_name,
              b.code AS booking_code, b.is_paid AS booking_is_paid,
              (SELECT GROUP_CONCAT(d.label, ' + ')
                 FROM session_devices sd JOIN devices d ON d.id = sd.device_id
                WHERE sd.session_id = ps.id) AS device_names
         FROM play_sessions ps
         LEFT JOIN cafe_tables ct ON ct.id = ps.table_id
         LEFT JOIN loyalty_customers lc ON lc.id = ps.loyalty_customer_id
         LEFT JOIN bookings b ON b.id = ps.booking_id
         JOIN staff s ON s.id = ps.opened_by
        WHERE ps.id = ?`).bind(id).first();
    if (!row)
      return fail(c, 404, "session", "Session not found.");
    const order2 = await openOrder(c.env.DB, id);
    const [devices, menu, settings, availableDevices, moveTables] = await Promise.all([
      c.env.DB.prepare(`SELECT sd.id, sd.device_id, sd.hourly_rate_minor, sd.added_at,
                d.label, t.code AS type_code
           FROM session_devices sd
           JOIN devices d ON d.id = sd.device_id
           JOIN device_types t ON t.id = d.device_type_id
          WHERE sd.session_id = ? AND sd.released_at IS NULL
          ORDER BY sd.added_at`).bind(id).all(),
      c.env.DB.prepare(`SELECT p.id, p.name, p.price_minor, c.name AS category
           FROM products p JOIN product_categories c ON c.id = p.category_id
          WHERE p.available = 1 AND p.deleted_at IS NULL
          ORDER BY p.sort_order, p.name COLLATE NOCASE`).all(),
      getSettings(c.env.DB),
      c.env.DB.prepare(`SELECT d.id, d.label, t.code AS type_code, t.hourly_rate_minor
           FROM devices d
           JOIN device_types t ON t.id = d.device_type_id
          WHERE d.deleted_at IS NULL AND d.status = 'available'
            AND d.id NOT IN (SELECT device_id FROM session_devices WHERE released_at IS NULL)
          ORDER BY t.sort_order, d.label`).all(),
      c.env.DB.prepare(`SELECT id, name FROM cafe_tables ct
          WHERE ct.deleted_at IS NULL AND ct.active = 1
            AND NOT EXISTS (
              SELECT 1 FROM play_sessions ps
               WHERE ps.table_id = ct.id AND ps.status = 'open'
            )
          ORDER BY ct.sort_order, ct.name`).all()
    ]);
    const itemRows = order2 ? await c.env.DB.prepare(`SELECT id, seq, name_snapshot, category_snapshot, qty, unit_price_minor,
                  line_total_minor, status, void_reason, created_at
             FROM order_items WHERE order_id = ? ORDER BY seq`).bind(order2).all() : { results: [] };
    const [paymentsResult, receiptRow, couponRow] = await Promise.all([
      c.env.DB.prepare(`SELECT p.id, p.amount_minor, p.direction, p.kind, p.method, p.reference,
                p.created_at, st.full_name AS taken_by_name
           FROM payments p JOIN staff st ON st.id = p.taken_by
          WHERE p.session_id = ? AND p.voided_at IS NULL
          ORDER BY p.created_at`).bind(id).all(),
      c.env.DB.prepare(`SELECT id FROM receipts WHERE session_id = ? AND kind = 'session' LIMIT 1`).bind(id).first(),
      c.env.DB.prepare(`SELECT c.code, cr.amount_minor
           FROM coupon_redemptions cr
           JOIN coupons c ON c.id = cr.coupon_id
          WHERE cr.session_id = ? AND cr.voided_at IS NULL
          LIMIT 1`).bind(id).first()
    ]);
    let coupon = couponRow ? { code: couponRow.code, amountMinor: couponRow.amount_minor } : null;
    let liveQuote = null;
    if (row.status === "open" && settings && couponRow) {
      const quote = await quoteSession(c.env.DB, id, settings, "elapsed", undefined, new Date().toISOString());
      if (quote) {
        const live = await applySessionCouponToQuote(c.env.DB, id, quote);
        if (live) {
          coupon = live;
          liveQuote = quote;
        }
      }
    }
    return c.json({
      session: {
        id: row.id,
        tableId: row.table_id,
        tableName: row.table_name ?? row.device_names ?? "جلسة",
        customerName: row.customer_name ?? "",
        status: row.status,
        startedAt: row.started_at,
        tableRateMinor: Number(row.table_rate_minor ?? 0),
        plannedEndAt: row.planned_end_at,
        endedAt: row.ended_at,
        openedBy: row.staff_name,
        billedMinutes: row.billed_minutes,
        attention: row.status === "open" && settings ? sessionAttention(settings, { started_at: row.started_at, planned_end_at: row.planned_end_at }, new Date) : null,
        booking: row.booking_id ? { code: row.booking_code ?? "", isPaid: Boolean(row.booking_is_paid) } : null
      },
      devices: (devices.results ?? []).map((device) => ({
        id: device.id,
        deviceId: device.device_id,
        label: device.label,
        typeCode: device.type_code,
        hourlyRateMinor: device.hourly_rate_minor,
        addedAt: device.added_at
      })),
      coupon,
      loyaltyCard: row.loyalty_customer_id ? {
        customerId: row.loyalty_customer_id,
        cardCode: row.loyalty_card_code ?? "",
        customerName: row.loyalty_customer_name ?? ""
      } : null,
      items: (itemRows.results ?? []).map(itemView),
      menu: (menu.results ?? []).map((product) => ({
        id: product.id,
        name: product.name,
        priceMinor: product.price_minor,
        category: product.category
      })),
      totals: liveQuote ? {
        itemsMinor: liveQuote.itemsMinor,
        timeMinor: liveQuote.timeMinor,
        discountMinor: liveQuote.discountMinor,
        taxMinor: liveQuote.taxMinor,
        totalMinor: liveQuote.totalMinor,
        paidMinor: row.paid_minor,
        balanceMinor: Math.max(0, liveQuote.balanceMinor),
        creditMinor: Math.max(0, row.paid_minor - liveQuote.totalMinor)
      } : {
        itemsMinor: row.items_amount_minor,
        timeMinor: row.time_amount_minor,
        discountMinor: row.discount_minor,
        taxMinor: row.tax_minor,
        totalMinor: row.total_minor,
        paidMinor: row.paid_minor,
        balanceMinor: row.status === "open" ? Math.max(0, row.balance_minor) : row.balance_minor,
        creditMinor: Math.max(0, row.paid_minor - row.total_minor)
      },
      currency: {
        symbol: settings?.currency_symbol ?? "ل.س",
        decimals: settings?.currency_decimals ?? 0
      },
      payments: (paymentsResult.results ?? []).map((payment) => ({
        id: payment.id,
        amountMinor: payment.amount_minor,
        direction: payment.direction,
        kind: payment.kind,
        method: payment.method,
        reference: payment.reference,
        createdAt: payment.created_at,
        takenBy: payment.taken_by_name
      })),
      receiptId: receiptRow?.id ?? null,
      canVoid: canManage(c.get("staff")),
      canAddCustom: canManage(c.get("staff")),
      canManage: canManage(c.get("staff")),
      availableDevices: row.status === "open" ? (availableDevices.results ?? []).map((device) => ({
        id: device.id,
        label: device.label,
        typeCode: device.type_code,
        hourlyRateMinor: device.hourly_rate_minor
      })) : [],
      tables: row.status === "open" ? (moveTables.results ?? []).map((table) => ({ id: table.id, name: table.name })) : [],
      canPay: row.status === "open",
      billing: {
        maxMinutes: settings?.max_session_minutes ?? 1440,
        roundingMinutes: settings?.rounding_minutes ?? 1,
        minimumChargeMinutes: settings?.minimum_charge_minutes ?? 0
      },
      wallet: {
        name: settings?.ewallet_name ?? null,
        address: settings?.ewallet_address ?? null,
        hasQr: Boolean(settings?.ewallet_qr_r2_key)
      }
    });
  });
  app.post("/api/sessions/:id/items", async (c) => {
    const staff = c.get("staff");
    const sessionId = c.req.param("id");
    const session = await c.env.DB.prepare(`SELECT id, status FROM play_sessions WHERE id = ?`).bind(sessionId).first();
    if (!session)
      return fail(c, 404, "session", "Session not found.");
    if (session.status !== "open")
      return fail(c, 409, "session_closed", "This session is closed.");
    const orderId = await openOrder(c.env.DB, sessionId);
    if (!orderId)
      return fail(c, 409, "order", "This session has no open order.");
    const body = await c.req.json().catch(() => null);
    const qty = Number(body?.qty ?? 1);
    if (!Number.isInteger(qty) || qty < 1 || qty > 99)
      return fail(c, 400, "qty", "Quantity must be between 1 and 99.");
    const note = typeof body?.note === "string" ? body.note.trim().slice(0, 200) : null;
    let name = "";
    let price = 0;
    let category = null;
    let productId = null;
    if (typeof body?.productId === "string" && body.productId) {
      const product = await c.env.DB.prepare(`SELECT p.id, p.name, p.price_minor, c.name AS category
           FROM products p JOIN product_categories c ON c.id = p.category_id
          WHERE p.id = ? AND p.available = 1 AND p.deleted_at IS NULL`).bind(body.productId).first();
      if (!product)
        return fail(c, 404, "product", "That menu item is not available.");
      productId = product.id;
      name = product.name;
      price = product.price_minor;
      category = product.category;
    } else {
      if (!canManage(staff))
        return fail(c, 403, "role", "Only an admin can add a custom-priced item.");
      name = typeof body?.name === "string" ? body.name.trim() : "";
      price = Number(body?.unitPriceMinor);
      if (name.length < 1 || name.length > 80)
        return fail(c, 400, "name", "Enter the item name.");
      if (!Number.isInteger(price) || price < 0 || price > 1e8)
        return fail(c, 400, "price", "Enter a valid price.");
      category = "Custom";
    }
    const id = crypto.randomUUID();
    const now = nowIso();
    let stock = null;
    if (productId) {
      stock = await takeStockForSale(c.env.DB, {
        productId,
        qty,
        refType: "order_item",
        refId: id,
        actorId: staff.id,
        at: now
      });
      if (!stock.ok) {
        if (stock.code === "out_of_stock")
          return fail(c, 409, "out_of_stock", `Not enough stock for ${name}. Available: ${stock.available ?? 0}.`);
        return fail(c, 404, "product", "That menu item is not available.");
      }
    }
    const taken = stock && stock.ok ? stock : null;
    const lines = [
      c.env.DB.prepare(`INSERT INTO order_items
           (id, order_id, seq, product_id, name_snapshot, category_snapshot, qty,
            unit_price_minor, line_discount_minor, line_total_minor, note,
            status, added_by, created_at, updated_at,
            unit_cost_micros, cogs_minor, stock_taken)
         SELECT ?, ?, COALESCE(MAX(seq), 0) + 1, ?, ?, ?, ?, ?, 0, ?, ?, 'active', ?, ?, ?,
                ?, ?, ?
           FROM order_items WHERE order_id = ?`).bind(id, orderId, productId, name, category, qty, price, price * qty, note, staff.id, now, now, taken?.unitCostMicros ?? 0, taken?.cogsMinor ?? 0, taken?.stockTaken ? 1 : 0, orderId)
    ];
    if (taken?.statement)
      lines.push(taken.statement);
    try {
      await c.env.DB.batch(lines);
    } catch (error) {
      if (taken?.compensate)
        await taken.compensate();
      console.error("session item add failed", error);
      return fail(c, 409, "item", "Could not add the item. Please retry.");
    }
    const itemsMinor = await recompute(c.env.DB, sessionId, orderId);
    await audit(c, "item.add", "order_items", id, null, {
      sessionId,
      name,
      qty,
      unitPriceMinor: price,
      unitCostMicros: taken?.unitCostMicros ?? 0,
      cogsMinor: taken?.cogsMinor ?? 0
    });
    const row = await c.env.DB.prepare(`SELECT id, seq, name_snapshot, category_snapshot, qty, unit_price_minor,
              line_total_minor, status, void_reason, created_at
         FROM order_items WHERE id = ?`).bind(id).first();
    return c.json({ item: row ? itemView(row) : null, totals: { itemsMinor } }, 201);
  });
  app.post("/api/order-items/:id/void", async (c) => {
    const staff = c.get("staff");
    if (!canManage(staff))
      return fail(c, 403, "role", "Only an admin can void an item.");
    const id = c.req.param("id");
    const item = await c.env.DB.prepare(`SELECT oi.id, oi.status, oi.name_snapshot, oi.line_total_minor,
              oi.order_id, o.session_id, oi.product_id, oi.qty,
              oi.unit_cost_micros, oi.stock_taken,
              o.status AS order_status, ps.status AS session_status
         FROM order_items oi
         JOIN orders o ON o.id = oi.order_id
         JOIN play_sessions ps ON ps.id = o.session_id
        WHERE oi.id = ?`).bind(id).first();
    if (!item)
      return fail(c, 404, "item", "Item not found.");
    if (item.status === "void")
      return fail(c, 409, "void", "That item is already voided.");
    if (item.order_status !== "open" || item.session_status !== "open")
      return fail(c, 409, "closed", "This session is closed; use a refund instead.");
    const body = await c.req.json().catch(() => null);
    const reason = typeof body?.reason === "string" && body.reason.trim() ? body.reason.trim().slice(0, 200) : null;
    const approval = await requireApproval(c, Number(item.line_total_minor ?? 0), body?.approvalSecret);
    if (!approval.ok)
      return approval.response;
    const now = nowIso();
    await c.env.DB.prepare(`UPDATE order_items SET status = 'void', voided_by = ?, voided_at = ?,
         void_reason = ?, approval_by = ?, updated_at = ? WHERE id = ?`).bind(staff.id, now, reason, approval.approvedBy, now, id).run();
    await returnStockForOrderItem(c.env.DB, item, "void", staff.id, reason, now);
    const itemsMinor = await recompute(c.env.DB, item.session_id, item.order_id);
    await audit(c, "item.void", "order_items", id, { status: "active" }, {
      status: "void",
      reason,
      name: item.name_snapshot,
      amountMinor: item.line_total_minor,
      approvedBy: approval.approvedBy
    });
    return c.json({ ok: true, totals: { itemsMinor } });
  });
  app.post("/api/sessions/:id/devices", async (c) => {
    const staff = c.get("staff");
    const session = await c.env.DB.prepare("SELECT id, status FROM play_sessions WHERE id = ?").bind(c.req.param("id")).first();
    if (!session)
      return fail(c, 404, "session", "Session not found.");
    if (session.status !== "open")
      return fail(c, 409, "closed", "This session is already closed.");
    const body = await c.req.json().catch(() => null);
    const deviceId = typeof body?.deviceId === "string" ? body.deviceId : "";
    if (!deviceId)
      return fail(c, 400, "device", "Pick a device.");
    const device = await c.env.DB.prepare(`SELECT d.id, d.label, t.hourly_rate_minor
         FROM devices d JOIN device_types t ON t.id = d.device_type_id
        WHERE d.id = ? AND d.deleted_at IS NULL AND d.status = 'available'`).bind(deviceId).first();
    if (!device)
      return fail(c, 400, "device", "This device is not available.");
    const live = await c.env.DB.prepare("SELECT 1 AS live FROM session_devices WHERE device_id = ? AND released_at IS NULL").bind(deviceId).first();
    if (live)
      return fail(c, 409, "device_live", "This device is already in a live session.");
    const id = crypto.randomUUID();
    const now = nowIso();
    try {
      await c.env.DB.prepare(`INSERT INTO session_devices
           (id, session_id, device_id, hourly_rate_minor, added_at, added_by)
         VALUES (?, ?, ?, ?, ?, ?)`).bind(id, session.id, device.id, device.hourly_rate_minor, now, staff.id).run();
    } catch {
      return fail(c, 409, "device_live", "This device is already in a live session.");
    }
    await audit(c, "session.device_add", "session_devices", id, null, {
      sessionId: session.id,
      deviceId: device.id,
      label: device.label,
      hourlyRateMinor: device.hourly_rate_minor
    });
    return c.json({
      device: {
        id,
        deviceId: device.id,
        label: device.label,
        hourlyRateMinor: device.hourly_rate_minor,
        addedAt: now
      }
    }, 201);
  });
  app.patch("/api/sessions/:id/table", async (c) => {
    const session = await c.env.DB.prepare(`SELECT ps.id, ps.table_id, ps.status, ct.name AS table_name
         FROM play_sessions ps LEFT JOIN cafe_tables ct ON ct.id = ps.table_id
        WHERE ps.id = ?`).bind(c.req.param("id")).first();
    if (!session)
      return fail(c, 404, "session", "Session not found.");
    if (session.status !== "open")
      return fail(c, 409, "closed", "This session is already closed.");
    const body = await c.req.json().catch(() => null);
    const tableId = typeof body?.tableId === "string" ? body.tableId : "";
    if (!tableId)
      return fail(c, 400, "table", "Pick a table.");
    if (tableId === session.table_id)
      return fail(c, 400, "same_table", "The session is already on this table.");
    const table = await c.env.DB.prepare(`SELECT id, name FROM cafe_tables
        WHERE id = ? AND deleted_at IS NULL AND active = 1`).bind(tableId).first();
    if (!table)
      return fail(c, 404, "table", "Table not found or inactive.");
    const live = await c.env.DB.prepare(`SELECT id FROM play_sessions WHERE table_id = ? AND status = 'open'`).bind(tableId).first();
    if (live)
      return fail(c, 409, "table_live", "That table already has a live session.");
    const now = nowIso();
    try {
      await c.env.DB.batch([
        c.env.DB.prepare("UPDATE play_sessions SET table_id = ?, updated_at = ? WHERE id = ?").bind(tableId, now, session.id),
        c.env.DB.prepare(`UPDATE orders SET table_id = ?, updated_at = ?
            WHERE session_id = ? AND status = 'open'`).bind(tableId, now, session.id)
      ]);
    } catch {
      return fail(c, 409, "table_live", "That table already has a live session.");
    }
    await audit(c, "session.move", "play_sessions", session.id, { tableId: session.table_id }, {
      tableId,
      tableName: table.name
    });
    return c.json({ table });
  });
  app.post("/api/sessions/:id/extend", async (c) => {
    const session = await c.env.DB.prepare(`SELECT id, status, started_at, planned_end_at FROM play_sessions WHERE id = ?`).bind(c.req.param("id")).first();
    if (!session)
      return fail(c, 404, "session", "Session not found.");
    if (session.status !== "open")
      return fail(c, 409, "closed", "This session is already closed.");
    const settings = await getSettings(c.env.DB);
    if (!settings)
      return fail(c, 503, "settings", "Settings are missing.");
    const body = await c.req.json().catch(() => null);
    const minutes = Number(body?.minutes);
    if (!Number.isInteger(minutes) || minutes < 15 || minutes > 240)
      return fail(c, 400, "minutes", "Add between 15 and 240 minutes.");
    const now = Date.now();
    const planned = session.planned_end_at ? new Date(session.planned_end_at).getTime() : NaN;
    const base = Number.isFinite(planned) ? planned : now;
    const started = new Date(session.started_at).getTime();
    const limit = started + settings.max_session_minutes * 60000;
    const next = base + minutes * 60000;
    if (next > limit)
      return fail(c, 400, "minutes", `The planned end cannot pass the ${settings.max_session_minutes}-minute maximum.`);
    const plannedEndAt = new Date(next).toISOString();
    await c.env.DB.prepare(`UPDATE play_sessions SET planned_end_at = ?, updated_at = ?
        WHERE id = ? AND status = 'open'`).bind(plannedEndAt, nowIso(), session.id).run();
    await audit(c, "session.extend", "play_sessions", session.id, { plannedEndAt: session.planned_end_at }, { plannedEndAt, addedMinutes: minutes });
    return c.json({ plannedEndAt });
  });
  app.post("/api/sessions/:id/cancel", async (c) => {
    const staff = c.get("staff");
    const id = c.req.param("id");
    const session = await c.env.DB.prepare(`SELECT ps.id, ps.status, ps.paid_minor,
              (SELECT COALESCE(SUM(CASE WHEN p.direction = 1
                                        THEN p.amount_minor ELSE -p.amount_minor END), 0)
                 FROM payments p
                WHERE p.session_id = ps.id AND p.voided_at IS NULL) AS net_paid,
              (SELECT p.method FROM payments p
                WHERE p.session_id = ps.id AND p.voided_at IS NULL
                ORDER BY p.created_at DESC LIMIT 1) AS last_method
         FROM play_sessions ps WHERE ps.id = ?`).bind(id).first();
    if (!session)
      return fail(c, 404, "session", "Session not found.");
    if (session.status !== "open")
      return fail(c, 409, "closed", "This session is already closed.");
    const body = await c.req.json().catch(() => null);
    const reason = typeof body?.reason === "string" ? body.reason.trim().slice(0, 160) : "";
    const refundMinor = Math.max(0, Number(session.net_paid) || 0);
    const method = isPaymentMethod(body?.method) ? body.method : isPaymentMethod(session.last_method) ? session.last_method : "cash";
    const now = nowIso();
    const activeLines = await c.env.DB.prepare(`SELECT oi.id, oi.product_id, oi.qty, oi.unit_cost_micros, oi.stock_taken
         FROM order_items oi JOIN orders o ON o.id = oi.order_id
        WHERE o.session_id = ? AND oi.status = 'active'`).bind(id).all();
    try {
      const statements = [
        c.env.DB.prepare(`UPDATE play_sessions
              SET status = 'void', ended_at = ?, closed_by = ?, close_reason = 'void',
                  billed_minutes = 0, time_amount_minor = 0, items_amount_minor = 0,
                  discount_minor = 0, tax_minor = 0, total_minor = 0, paid_minor = 0,
                  balance_minor = 0, updated_at = ?
            WHERE id = ? AND status = 'open'`).bind(now, staff.id, now, id),
        c.env.DB.prepare(`UPDATE session_devices SET released_at = ?
            WHERE session_id = ? AND released_at IS NULL`).bind(now, id),
        c.env.DB.prepare(`UPDATE orders SET status = 'void', voided_at = ?, void_reason = ?, updated_at = ?
            WHERE session_id = ? AND status = 'open'`).bind(now, reason || "Session cancelled", now, id),
        c.env.DB.prepare(`UPDATE order_items
              SET status = 'void', voided_by = ?, voided_at = ?, void_reason = ?,
                  updated_at = ?
            WHERE order_id IN (SELECT id FROM orders WHERE session_id = ?)
              AND status = 'active'`).bind(staff.id, now, reason || "Session cancelled", now, id),
        c.env.DB.prepare(`UPDATE queue_entries
              SET status = 'waiting', session_id = NULL, seated_at = NULL, updated_at = ?
            WHERE session_id = ? AND status = 'seated'`).bind(now, id),
        c.env.DB.prepare(`UPDATE coupons SET used_count = CASE WHEN used_count > 0 THEN used_count - 1 ELSE 0 END,
             updated_at = ?
            WHERE id IN (SELECT coupon_id FROM coupon_redemptions
                          WHERE session_id = ? AND voided_at IS NULL)`).bind(now, id),
        c.env.DB.prepare(`UPDATE coupon_redemptions SET voided_at = ?
            WHERE session_id = ? AND voided_at IS NULL`).bind(now, id)
      ];
      if (refundMinor > 0)
        statements.push(c.env.DB.prepare(`INSERT INTO payments
               (id, session_id, amount_minor, direction, kind, method, note,
                taken_by, approved_by, created_at)
             VALUES (?, ?, ?, -1, 'refund', ?, ?, ?, ?, ?)`).bind(crypto.randomUUID(), id, refundMinor, method, reason || "Session cancelled", staff.id, null, now));
      await c.env.DB.batch(statements);
    } catch (error) {
      console.error("session cancel failed", error);
      return fail(c, 409, "cancel", "Could not cancel the session. Please retry.");
    }
    for (const line of activeLines.results ?? [])
      await returnStockForOrderItem(c.env.DB, line, "cancel", staff.id, reason || "Session cancelled", now);
    await audit(c, "session.cancel", "play_sessions", id, { status: "open" }, { status: "void", reason: reason || null, refundMinor, method });
    return c.json({ cancelled: true, refundMinor });
  });
}

// src/worker/stage3.ts
async function loadSession(db, id) {
  return db.prepare(`SELECT ps.id, ps.booking_id, ps.table_id, ps.loyalty_customer_id, ps.status,
              ps.started_at, ps.ended_at,
              ps.items_amount_minor, ps.discount_minor, ps.tax_minor,
              ps.total_minor, ps.paid_minor, ps.balance_minor,
              ps.opened_by, ct.name AS table_name, s.full_name AS opened_by_name
         FROM play_sessions ps
         LEFT JOIN cafe_tables ct ON ct.id = ps.table_id
         JOIN staff s ON s.id = ps.opened_by
        WHERE ps.id = ?`).bind(id).first();
}
async function listPayments(db, sessionId) {
  const result = await db.prepare(`SELECT p.id, p.amount_minor, p.direction, p.kind, p.method, p.reference,
              p.created_at, s.full_name AS taken_by_name
         FROM payments p JOIN staff s ON s.id = p.taken_by
        WHERE p.session_id = ? AND p.voided_at IS NULL
        ORDER BY p.created_at`).bind(sessionId).all();
  return (result.results ?? []).map((row) => ({
    id: row.id,
    amountMinor: row.amount_minor,
    direction: row.direction,
    kind: row.kind,
    method: row.method,
    reference: row.reference,
    createdAt: row.created_at,
    takenBy: row.taken_by_name
  }));
}
function registerStage3(app) {
  app.post("/api/sessions/:id/quote", async (c) => {
    const session = await loadSession(c.env.DB, c.req.param("id"));
    if (!session)
      return fail(c, 404, "session", "Session not found.");
    const settings = await getSettings(c.env.DB);
    if (!settings)
      return fail(c, 503, "settings", "Settings are missing.");
    if (session.status !== "open")
      return fail(c, 409, "closed", "This session is already closed.");
    const body = await c.req.json().catch(() => null);
    const mode = body?.mode === "manual" ? "manual" : "elapsed";
    const minutes = Number(body?.minutes);
    if (mode === "manual" && (!Number.isInteger(minutes) || minutes < 1 || minutes > settings.max_session_minutes))
      return fail(c, 400, "minutes", `Enter between 1 and ${settings.max_session_minutes} minutes.`);
    const quote = await quoteSession(c.env.DB, session.id, settings, mode, mode === "manual" ? minutes : undefined, nowIso());
    if (!quote)
      return fail(c, 404, "session", "Session not found.");
    const coupon = await applySessionCouponToQuote(c.env.DB, session.id, quote);
    return c.json({
      quote,
      coupon,
      currency: { symbol: settings.currency_symbol, decimals: settings.currency_decimals },
      payments: await listPayments(c.env.DB, session.id)
    });
  });
  app.post("/api/sessions/:id/payments", async (c) => {
    const staff = c.get("staff");
    const session = await loadSession(c.env.DB, c.req.param("id"));
    if (!session)
      return fail(c, 404, "session", "Session not found.");
    if (session.status !== "open")
      return fail(c, 409, "session_closed", "The session is closed; settle it at close instead.");
    const body = await c.req.json().catch(() => null);
    const amountMinor = Number(body?.amountMinor);
    const method = body?.method;
    if (!Number.isInteger(amountMinor) || amountMinor <= 0 || amountMinor > 1e8)
      return fail(c, 400, "amount", "Enter a valid amount.");
    if (!isPaymentMethod(method))
      return fail(c, 400, "method", "Pick a payment method.");
    const reference = typeof body?.reference === "string" ? body.reference.trim().slice(0, 120) : null;
    const paid = session.paid_minor + amountMinor;
    const balance = Math.max(0, session.total_minor - paid);
    const kind = balance === 0 ? "settle" : "part";
    const id = crypto.randomUUID();
    const now = nowIso();
    await c.env.DB.batch([
      c.env.DB.prepare(`INSERT INTO payments
           (id, session_id, amount_minor, direction, kind, method, reference, taken_by, created_at)
         VALUES (?, ?, ?, 1, ?, ?, ?, ?, ?)`).bind(id, session.id, amountMinor, kind, method, reference, staff.id, now),
      c.env.DB.prepare("UPDATE play_sessions SET paid_minor = ?, balance_minor = ?, updated_at = ? WHERE id = ?").bind(paid, balance, now, session.id),
      c.env.DB.prepare(`UPDATE orders SET paid_minor = ?, updated_at = ?
          WHERE session_id = ? AND status = 'open'`).bind(paid, now, session.id)
    ]);
    await audit(c, "payment.take", "payments", id, null, {
      sessionId: session.id,
      amountMinor,
      method,
      kind
    });
    return c.json({
      payments: await listPayments(c.env.DB, session.id),
      totals: { paidMinor: paid, balanceMinor: balance, creditMinor: Math.max(0, paid - session.total_minor) }
    });
  });
  app.post("/api/sessions/:id/close", async (c) => {
    const staff = c.get("staff");
    const session = await loadSession(c.env.DB, c.req.param("id"));
    if (!session)
      return fail(c, 404, "session", "Session not found.");
    const settings = await getSettings(c.env.DB);
    if (!settings)
      return fail(c, 503, "settings", "Settings are missing.");
    if (session.status !== "open") {
      const existing = await c.env.DB.prepare(`SELECT id FROM receipts WHERE session_id = ? AND kind = 'session' LIMIT 1`).bind(session.id).first();
      return fail(c, 409, "closed", existing ? `Session already closed. Receipt ${existing.id}.` : "Session already closed.");
    }
    const body = await c.req.json().catch(() => null);
    const mode = body?.mode === "manual" ? "manual" : "elapsed";
    const minutes = Number(body?.minutes);
    if (mode === "manual" && (!Number.isInteger(minutes) || minutes < 1 || minutes > settings.max_session_minutes))
      return fail(c, 400, "minutes", `Enter between 1 and ${settings.max_session_minutes} minutes.`);
    const endAt = nowIso();
    const quote = await quoteSession(c.env.DB, session.id, settings, mode, mode === "manual" ? minutes : undefined, endAt);
    if (!quote)
      return fail(c, 404, "session", "Session not found.");
    await applySessionCouponToQuote(c.env.DB, session.id, quote);
    const typedCode = normalizeCard(body?.loyaltyCode);
    const detachCard = !typedCode && body?.loyaltyDetach === true;
    const usesSessionCard = !typedCode && !detachCard && Boolean(session.loyalty_customer_id);
    let loyaltyCode = typedCode;
    if (usesSessionCard) {
      const carried = await c.env.DB.prepare("SELECT card_code FROM loyalty_customers WHERE id = ?").bind(session.loyalty_customer_id).first();
      loyaltyCode = carried?.card_code ?? "";
    }
    const loyalty = await applyReward(c.env.DB, settings, {
      code: loyaltyCode,
      eligibleMinor: quote.totalMinor,
      useReward: body?.loyaltyReward !== false
    });
    if (!loyalty.ok && !usesSessionCard)
      return fail(c, 400, loyalty.error.code, loyalty.error.message);
    const ticket = loyalty.ok ? loyalty.ticket : null;
    const loyaltyDiscount = ticket?.discountMinor ?? 0;
    const totalMinor = Math.max(0, quote.totalMinor - loyaltyDiscount);
    const dueMinor = totalMinor - quote.paidMinor;
    const program = loyaltyProgram(settings);
    let stamp = null;
    if (ticket && program.enabled) {
      const stamped = await c.env.DB.prepare(`SELECT 1 AS n FROM loyalty_ledger
          WHERE kind = 'stamp' AND (session_id = ? OR booking_id = ?)`).bind(session.id, session.booking_id).first();
      if (!stamped) {
        const plan = planPoints(program, quote.billedMinutes, ticket.stamps, ticket.rewardsAfter);
        stamp = { plan, goal: program.stampGoal };
      }
    }
    const finalCardId = detachCard ? null : ticket?.customerId ?? session.loyalty_customer_id;
    let finalPayment = null;
    let paid = quote.paidMinor;
    const refundMinor = dueMinor < 0 ? -dueMinor : 0;
    const approval = await requireApproval(c, refundMinor, body?.approvalSecret);
    if (!approval.ok)
      return approval.response;
    if (refundMinor > 0) {
      const previous = await c.env.DB.prepare(`SELECT method FROM payments
          WHERE session_id = ? AND direction = 1 AND voided_at IS NULL
          ORDER BY created_at DESC LIMIT 1`).bind(session.id).first();
      const method = isPaymentMethod(body?.method) ? body.method : isPaymentMethod(previous?.method) ? previous.method : "cash";
      paid = totalMinor;
      finalPayment = {
        id: crypto.randomUUID(),
        amountMinor: refundMinor,
        direction: -1,
        kind: "refund",
        method,
        reference: typeof body?.reference === "string" ? body.reference.trim().slice(0, 120) : null,
        createdAt: endAt,
        takenBy: staff.full_name
      };
    } else if (body && body.amountMinor != null) {
      const amountMinor = Number(body.amountMinor);
      if (!Number.isInteger(amountMinor) || amountMinor <= 0 || amountMinor > 1e8)
        return fail(c, 400, "amount", "Enter a valid amount.");
      if (!isPaymentMethod(body.method))
        return fail(c, 400, "method", "Pick a payment method.");
      if (amountMinor > dueMinor)
        return fail(c, 400, "amount", "The collected amount is larger than the remaining balance.");
      paid += amountMinor;
      finalPayment = {
        id: crypto.randomUUID(),
        amountMinor,
        direction: 1,
        kind: "settle",
        method: body.method,
        reference: typeof body.reference === "string" ? body.reference.trim().slice(0, 120) : null,
        createdAt: endAt,
        takenBy: staff.full_name
      };
    }
    const balance = totalMinor - paid;
    const [itemsResult, existingPayments] = await Promise.all([
      c.env.DB.prepare(`SELECT oi.seq, oi.name_snapshot, oi.qty, oi.unit_price_minor, oi.line_total_minor
           FROM order_items oi JOIN orders o ON o.id = oi.order_id
          WHERE o.session_id = ? AND oi.status = 'active' ORDER BY oi.seq`).bind(session.id).all(),
      listPayments(c.env.DB, session.id)
    ]);
    const items = (itemsResult.results ?? []).map((item) => ({
      seq: item.seq,
      name: item.name_snapshot,
      qty: item.qty,
      unitPriceMinor: item.unit_price_minor,
      lineTotalMinor: item.line_total_minor
    }));
    const payments = finalPayment ? [...existingPayments, finalPayment] : existingPayments;
    const seq = await nextReceiptNumber(c.env.DB, settings, new Date(endAt));
    const receiptId = crypto.randomUUID();
    const payload = {
      cafeName: settings.cafe_name,
      currency: settings.currency,
      symbol: settings.currency_symbol,
      decimals: settings.currency_decimals,
      number: seq.number,
      issuedAt: endAt,
      tableName: session.table_name ?? (quote.devices.map((device) => device.label).join(" + ") || "جلسة"),
      openedAt: session.started_at,
      closedAt: endAt,
      openedBy: session.opened_by_name,
      closedBy: staff.full_name,
      devices: quote.devices.map((device) => ({
        label: device.label,
        typeCode: device.typeCode,
        minutes: device.minutes,
        rateMinor: device.rateMinor,
        amountMinor: device.amountMinor
      })),
      tableTime: quote.table ? {
        label: quote.table.label,
        minutes: quote.table.minutes,
        rateMinor: quote.table.rateMinor,
        amountMinor: quote.table.amountMinor
      } : null,
      items,
      totals: {
        timeMinor: quote.timeMinor,
        itemsMinor: quote.itemsMinor,
        discountMinor: quote.discountMinor,
        loyaltyDiscountMinor: loyaltyDiscount,
        taxMinor: quote.taxMinor,
        totalMinor
      },
      loyalty: ticket ? {
        cardCode: ticket.cardCode,
        customerName: ticket.customerName,
        rewardUsed: ticket.rewardUsed,
        discountMinor: ticket.discountMinor,
        stamps: stamp?.plan.stampsAfter ?? ticket.stamps,
        goal: ticket.goal,
        rewardsAfter: stamp?.plan.rewardsAfter ?? ticket.rewardsAfter,
        pointsAwarded: stamp?.plan.pointsAwarded ?? 0,
        stampAdded: stamp ? 1 : 0
      } : null,
      payments,
      paidMinor: paid,
      balanceMinor: balance,
      refundMinor,
      ewalletAddress: settings.ewallet_address,
      receiptFooter: settings.receipt_footer
    };
    const statements = [
      c.env.DB.prepare(`UPDATE play_sessions SET status = 'closed', ended_at = ?, billed_minutes = ?,
           time_amount_minor = ?, discount_minor = ?, total_minor = ?, paid_minor = ?,
           balance_minor = ?, loyalty_customer_id = ?, closed_by = ?, updated_at = ?
         WHERE id = ?`).bind(endAt, quote.billedMinutes, quote.timeMinor, quote.discountMinor, totalMinor, paid, balance, finalCardId, staff.id, endAt, session.id),
      c.env.DB.prepare(`UPDATE orders SET status = 'settled', settled_at = ?, total_minor = ?,
           paid_minor = ?, updated_at = ?
         WHERE session_id = ? AND status = 'open'`).bind(endAt, totalMinor, paid, endAt, session.id),
      c.env.DB.prepare(`INSERT INTO receipts
           (id, kind, number, seq_date, seq_no, session_id, subtotal_minor,
            item_discount_minor, order_discount_minor, tax_minor, total_minor,
            paid_minor, refund_minor, currency, payload_json, issued_by, issued_at,
            loyalty_customer_id, loyalty_discount_minor, loyalty_reward_used)
         VALUES (?, 'session', ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).bind(receiptId, seq.number, seq.seqDate, seq.seqNo, session.id, quote.itemsMinor, quote.discountMinor, quote.taxMinor, totalMinor, paid, refundMinor, settings.currency, JSON.stringify(payload), staff.id, endAt, ticket?.customerId ?? null, loyaltyDiscount, ticket?.rewardUsed ?? 0)
    ];
    for (const device of quote.devices)
      statements.push(c.env.DB.prepare(`UPDATE session_devices SET minutes_billed = ?, amount_minor = ?,
             released_at = ? WHERE id = ?`).bind(device.minutes, device.amountMinor, endAt, device.id));
    if (ticket)
      statements.push(...loyaltyStatements(c.env.DB, ticket, receiptId, endAt, { sessionId: session.id }));
    if (ticket && stamp)
      statements.push(...stampStatements(c.env.DB, {
        customerId: ticket.customerId,
        plan: stamp.plan,
        sessionId: session.id,
        goal: stamp.goal,
        at: endAt,
        note: `Points from session ${session.table_name ?? "walk-in"}`
      }));
    if (finalPayment)
      statements.push(c.env.DB.prepare(`INSERT INTO payments
             (id, session_id, amount_minor, direction, kind, method, reference, taken_by,
              approved_by, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).bind(finalPayment.id, session.id, finalPayment.amountMinor, finalPayment.direction, finalPayment.kind, finalPayment.method, finalPayment.reference, staff.id, approval.approvedBy, endAt));
    try {
      await c.env.DB.batch(statements);
    } catch (error) {
      console.error("close failed", error);
      return fail(c, 409, "close", "Could not close the session. Please retry.");
    }
    await audit(c, "session.close", "play_sessions", session.id, null, {
      mode,
      minutes: mode === "manual" ? minutes : quote.billedMinutes,
      timeMinor: quote.timeMinor,
      itemsMinor: quote.itemsMinor,
      totalMinor,
      paidMinor: paid,
      balanceMinor: balance,
      refundMinor,
      approvedBy: approval.approvedBy,
      receiptId,
      loyalty: ticket ? {
        cardCode: ticket.cardCode,
        rewardUsed: ticket.rewardUsed,
        discountMinor: ticket.discountMinor,
        stamps: ticket.stamps,
        rewardsAfter: ticket.rewardsAfter,
        stamp: stamp ? {
          pointsAwarded: stamp.plan.pointsAwarded,
          stamps: stamp.plan.stampsAfter,
          rewardsAfter: stamp.plan.rewardsAfter,
          completed: stamp.plan.completed
        } : null
      } : null
    });
    return c.json({
      receiptId,
      receiptNumber: seq.number,
      totals: { totalMinor, paidMinor: paid, balanceMinor: balance }
    });
  });
  app.get("/api/receipts", async (c) => {
    const settings = await getSettings(c.env.DB);
    if (!settings)
      return fail(c, 503, "settings", "Settings are missing.");
    const date = c.req.query("date") ?? "";
    const number = (c.req.query("number") ?? "").trim();
    const table = (c.req.query("table") ?? "").trim();
    const amount = c.req.query("amount") ?? "";
    const where = [];
    const binds = [];
    if (date) {
      if (!isDate(date))
        return fail(c, 400, "date", "Use a YYYY-MM-DD date.");
      where.push("r.seq_date = ?");
      binds.push(date);
    }
    if (number) {
      where.push("UPPER(r.number) LIKE ?");
      binds.push(`%${number.toUpperCase()}%`);
    }
    if (table) {
      where.push("(ct.name LIKE ? OR ps.table_id = ? OR o.table_id = ?)");
      binds.push(`%${table}%`, table, table);
    }
    if (amount) {
      const value = Number(amount);
      if (!Number.isInteger(value) || value < 0)
        return fail(c, 400, "amount", "Enter the total as an integer minor amount.");
      where.push("r.total_minor = ?");
      binds.push(value);
    }
    const rows = await c.env.DB.prepare(`SELECT r.id, r.number, r.kind, r.issued_at, r.seq_date, r.total_minor,
              r.paid_minor, r.refund_minor, r.currency, r.reprint_count,
              r.last_reprint_at, r.voided_at,
              ct.name AS table_name, s.full_name AS issued_by_name, o.kind AS order_kind,
              (SELECT GROUP_CONCAT(d.label, ' + ')
                 FROM session_devices sd JOIN devices d ON d.id = sd.device_id
                WHERE sd.session_id = ps.id) AS device_names
         FROM receipts r
         LEFT JOIN play_sessions ps ON ps.id = r.session_id
         LEFT JOIN orders o ON o.id = r.order_id
         LEFT JOIN cafe_tables ct ON ct.id = COALESCE(ps.table_id, o.table_id)
         JOIN staff s ON s.id = r.issued_by
         ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
        ORDER BY r.issued_at DESC, r.seq_no DESC
        LIMIT 100`).bind(...binds).all();
    return c.json({
      receipts: (rows.results ?? []).map((row) => ({
        id: row.id,
        number: row.number,
        kind: row.kind,
        issuedAt: row.issued_at,
        date: row.seq_date,
        tableName: row.table_name ?? row.device_names,
        orderKind: row.order_kind,
        totalMinor: row.total_minor,
        paidMinor: row.paid_minor,
        refundMinor: row.refund_minor,
        currency: row.currency,
        issuedBy: row.issued_by_name,
        reprintCount: Number(row.reprint_count ?? 0),
        lastReprintAt: row.last_reprint_at,
        voidedAt: row.voided_at
      })),
      currency: { symbol: settings.currency_symbol, decimals: settings.currency_decimals },
      today: localDate(settings)
    });
  });
  app.post("/api/receipts/:id/reprint", async (c) => {
    const id = c.req.param("id");
    const row = await c.env.DB.prepare("SELECT id, number, reprint_count, voided_at FROM receipts WHERE id = ?").bind(id).first();
    if (!row)
      return fail(c, 404, "receipt", "Receipt not found.");
    if (row.voided_at)
      return fail(c, 409, "receipt_void", "This receipt is void; it cannot be reprinted.");
    const now = nowIso();
    await c.env.DB.prepare("UPDATE receipts SET reprint_count = reprint_count + 1, last_reprint_at = ? WHERE id = ?").bind(now, id).run();
    const reprintCount = Number(row.reprint_count ?? 0) + 1;
    await audit(c, "receipt.reprint", "receipts", id, { reprintCount: row.reprint_count }, {
      reprintCount
    });
    return c.json({ reprintCount, reprintedAt: now });
  });
  app.get("/api/receipts/:id", async (c) => {
    const row = await c.env.DB.prepare(`SELECT id, number, issued_at, payload_json, reprint_count, voided_at
         FROM receipts WHERE id = ?`).bind(c.req.param("id")).first();
    if (!row)
      return fail(c, 404, "receipt", "Receipt not found.");
    let payload = null;
    try {
      payload = JSON.parse(row.payload_json);
    } catch {
      payload = null;
    }
    return c.json({
      receipt: {
        id: row.id,
        number: row.number,
        issuedAt: row.issued_at,
        voidedAt: row.voided_at,
        reprintCount: row.reprint_count,
        payload
      }
    });
  });
}

// src/worker/bookingDelete.ts
function insertRow(db, table, row) {
  const columns = Object.keys(row);
  return db.prepare(`INSERT INTO ${table} (${columns.map((name) => `"${name}"`).join(", ")})
       VALUES (${columns.map(() => "?").join(", ")})`).bind(...columns.map((name) => row[name] ?? null));
}
function bookingRestoreStatements(db, snapshot) {
  const statements = [];
  if (!snapshot?.booking?.id)
    return statements;
  statements.push(insertRow(db, "bookings", snapshot.booking));
  for (const device of snapshot.devices ?? [])
    statements.push(db.prepare(`INSERT INTO booking_devices (booking_id, device_id, hourly_rate_minor)
           VALUES (?, ?, ?)`).bind(snapshot.booking.id, device.device_id, Number(device.hourly_rate_minor ?? 0)));
  for (const payment of snapshot.payments ?? [])
    statements.push(insertRow(db, "payments", payment));
  const loyalty = snapshot.loyalty;
  if (loyalty?.ledger)
    statements.push(insertRow(db, "loyalty_ledger", loyalty.ledger));
  if (loyalty?.card)
    statements.push(db.prepare(`UPDATE loyalty_customers SET stamps = ?, lifetime_stamps = ?, updated_at = ?
            WHERE id = ?`).bind(Number(loyalty.card.stamps ?? 0), Number(loyalty.card.lifetime_stamps ?? 0), nowIso(), loyalty.card.id));
  return statements;
}
function registerBookingDelete(app) {
  app.delete("/api/bookings/:id", async (c) => {
    if (c.get("staff").role !== "superadmin")
      return fail(c, 403, "role", "Only the owner can delete a booking.");
    const id = c.req.param("id");
    const booking = await c.env.DB.prepare("SELECT * FROM bookings WHERE id = ?").bind(id).first();
    if (!booking)
      return fail(c, 404, "booking", "Booking not found.");
    const live = await c.env.DB.prepare(`SELECT id FROM play_sessions WHERE booking_id = ? AND status = 'open'`).bind(id).first();
    if (live)
      return fail(c, 409, "booking_live", "This booking has an open session; close it first.");
    const receipt = await c.env.DB.prepare(`SELECT r.id FROM receipts r JOIN play_sessions ps ON ps.id = r.session_id
        WHERE ps.booking_id = ? LIMIT 1`).bind(id).first();
    if (receipt)
      return fail(c, 409, "booking_receipt", "This booking became a visit with a receipt; delete the receipt from Receipts (الفواتير).");
    const body = await c.req.json().catch(() => null);
    const reason = typeof body?.reason === "string" && body.reason.trim() ? body.reason.trim().slice(0, 200) : null;
    const devices = await c.env.DB.prepare("SELECT device_id, hourly_rate_minor FROM booking_devices WHERE booking_id = ?").bind(id).all();
    const payments = await c.env.DB.prepare("SELECT * FROM payments WHERE booking_id = ?").bind(id).all();
    const ledger = await c.env.DB.prepare(`SELECT * FROM loyalty_ledger WHERE booking_id = ? AND kind = 'stamp'`).bind(id).first();
    const card = ledger ? await c.env.DB.prepare("SELECT id, stamps, lifetime_stamps FROM loyalty_customers WHERE id = ?").bind(ledger.customer_id).first() : null;
    const settings = await getSettings(c.env.DB);
    const bookedMinutes = Math.max(0, Math.round((Date.parse(String(booking.ends_at)) - Date.parse(String(booking.starts_at))) / 60000));
    const earned = ledger && settings ? planPoints(loyaltyProgram(settings), bookedMinutes, 0, 0).pointsAwarded : 0;
    const snapshot = {
      reason,
      booking,
      devices: devices.results ?? [],
      payments: payments.results ?? [],
      loyalty: ledger ? {
        ledger,
        card: card ? {
          id: card.id,
          stamps: Number(card.stamps ?? 0),
          lifetime_stamps: Number(card.lifetime_stamps ?? 0)
        } : null
      } : null
    };
    const now = nowIso();
    const statements = [
      c.env.DB.prepare("DELETE FROM booking_devices WHERE booking_id = ?").bind(id),
      c.env.DB.prepare("DELETE FROM payments WHERE booking_id = ?").bind(id),
      c.env.DB.prepare("UPDATE play_sessions SET booking_id = NULL WHERE booking_id = ?").bind(id)
    ];
    if (ledger) {
      statements.push(c.env.DB.prepare("DELETE FROM loyalty_ledger WHERE id = ?").bind(ledger.id));
      if (card && earned > 0)
        statements.push(c.env.DB.prepare(`UPDATE loyalty_customers
                SET stamps = MAX(0, stamps - ?), lifetime_stamps = MAX(0, lifetime_stamps - ?),
                    updated_at = ?
              WHERE id = ?`).bind(earned, earned, now, card.id));
    }
    statements.push(c.env.DB.prepare("DELETE FROM bookings WHERE id = ?").bind(id));
    try {
      await c.env.DB.batch(statements);
    } catch (error) {
      console.error("booking delete failed", error);
      return fail(c, 409, "booking", "Could not delete the booking. Please retry.");
    }
    await audit(c, "booking.delete", "bookings", id, snapshot, null);
    return c.json({ removed: true, code: booking.code });
  });
}

// src/worker/receiptDelete.ts
var marks = (count) => Array.from({ length: count }, () => "?").join(", ");
async function rows(db, sql, ...binds) {
  const result = await db.prepare(sql).bind(...binds).all();
  return result.results ?? [];
}
function unique(list) {
  const seen = new Set;
  const out = [];
  for (const row of list) {
    const id = String(row.id ?? "");
    if (seen.has(id))
      continue;
    seen.add(id);
    out.push(row);
  }
  return out;
}
function bookingMinutes(booking) {
  if (!booking)
    return 0;
  const start = Date.parse(String(booking.starts_at));
  const end = Date.parse(String(booking.ends_at));
  return Number.isFinite(start) && Number.isFinite(end) ? Math.max(0, Math.round((end - start) / 60000)) : 0;
}
function stampPoints(row, session, booking) {
  if (session && row.session_id && row.session_id === session.id)
    return sessionPoints(Number(session.billed_minutes ?? 0));
  if (booking && row.booking_id && row.booking_id === booking.id)
    return sessionPoints(bookingMinutes(booking));
  return 0;
}
function receiptRestoreStatements(db, snapshot) {
  const statements = [];
  const insertAll = (table, list) => {
    for (const row of list ?? [])
      statements.push(insertRow(db, table, row));
  };
  if (snapshot.booking) {
    statements.push(insertRow(db, "bookings", snapshot.booking));
    insertAll("booking_devices", snapshot.bookingDevices);
  }
  if (snapshot.session) {
    statements.push(insertRow(db, "play_sessions", snapshot.session));
    insertAll("session_devices", snapshot.sessionDevices);
  }
  insertAll("orders", snapshot.orders);
  insertAll("order_items", snapshot.orderItems);
  insertAll("receipts", snapshot.receipts);
  insertAll("payments", snapshot.payments);
  insertAll("coupon_redemptions", snapshot.redemptions);
  insertAll("loyalty_ledger", snapshot.ledger);
  for (const entry of snapshot.queueEntries ?? [])
    statements.push(db.prepare("UPDATE queue_entries SET session_id = ?, updated_at = ? WHERE id = ?").bind(snapshot.session?.id ?? null, nowIso(), entry.id));
  for (const card of snapshot.cards ?? [])
    statements.push(db.prepare(`UPDATE loyalty_customers
              SET stamps = ?, lifetime_stamps = ?, rewards = ?,
                  lifetime_spend_minor = ?, updated_at = ?
            WHERE id = ?`).bind(card.stamps, card.lifetime_stamps, card.rewards, card.lifetime_spend_minor, nowIso(), card.id));
  for (const coupon of snapshot.coupons ?? [])
    statements.push(db.prepare("UPDATE coupons SET used_count = used_count + ?, updated_at = ? WHERE id = ?").bind(coupon.redeemed, nowIso(), coupon.id));
  return statements;
}
function registerReceiptDelete(app) {
  app.delete("/api/receipts/:id", async (c) => {
    if (c.get("staff").role !== "superadmin")
      return fail(c, 403, "role", "Only the owner can delete a receipt.");
    const id = c.req.param("id");
    const receipt = await c.env.DB.prepare("SELECT * FROM receipts WHERE id = ?").bind(id).first();
    if (!receipt)
      return fail(c, 404, "receipt", "Receipt not found.");
    let sessionId = typeof receipt.session_id === "string" ? receipt.session_id : null;
    let session = null;
    if (sessionId)
      session = await c.env.DB.prepare("SELECT * FROM play_sessions WHERE id = ?").bind(sessionId).first();
    if (!session && typeof receipt.order_id === "string") {
      const order2 = await c.env.DB.prepare("SELECT * FROM orders WHERE id = ?").bind(receipt.order_id).first();
      if (order2 && typeof order2.session_id === "string") {
        sessionId = order2.session_id;
        session = await c.env.DB.prepare("SELECT * FROM play_sessions WHERE id = ?").bind(sessionId).first();
      }
    }
    if (session?.status === "open")
      return fail(c, 409, "session_open", "This visit is still open; close it first.");
    const body = await c.req.json().catch(() => null);
    const reason = typeof body?.reason === "string" && body.reason.trim() ? body.reason.trim().slice(0, 200) : null;
    const orders = unique((sessionId ? await rows(c.env.DB, "SELECT * FROM orders WHERE session_id = ?", sessionId) : []).concat(typeof receipt.order_id === "string" ? await rows(c.env.DB, "SELECT * FROM orders WHERE id = ?", receipt.order_id) : []));
    const orderIds = orders.map((order2) => String(order2.id));
    const orderMarks = marks(orderIds.length);
    const receipts = unique([receipt].concat(sessionId ? await rows(c.env.DB, "SELECT * FROM receipts WHERE session_id = ?", sessionId) : [], orderIds.length ? await rows(c.env.DB, `SELECT * FROM receipts WHERE order_id IN (${orderMarks})`, ...orderIds) : []));
    const receiptIds = receipts.map((row) => String(row.id));
    let booking = null;
    const bookingId = session && typeof session.booking_id === "string" ? session.booking_id : null;
    if (bookingId && sessionId) {
      const shared = await c.env.DB.prepare("SELECT COUNT(*) AS n FROM play_sessions WHERE booking_id = ? AND id <> ?").bind(bookingId, sessionId).first();
      if (Number(shared?.n ?? 0) === 0) {
        booking = await c.env.DB.prepare("SELECT * FROM bookings WHERE id = ?").bind(bookingId).first();
      }
    }
    const orderItems = orderIds.length ? await rows(c.env.DB, `SELECT * FROM order_items WHERE order_id IN (${orderMarks})`, ...orderIds) : [];
    const sessionDevices = sessionId ? await rows(c.env.DB, "SELECT * FROM session_devices WHERE session_id = ?", sessionId) : [];
    const queueEntries = sessionId ? await rows(c.env.DB, "SELECT * FROM queue_entries WHERE session_id = ?", sessionId) : [];
    const bookingDevices = booking ? await rows(c.env.DB, "SELECT * FROM booking_devices WHERE booking_id = ?", booking.id) : [];
    const payments = unique((sessionId ? await rows(c.env.DB, "SELECT * FROM payments WHERE session_id = ?", sessionId) : []).concat(orderIds.length ? await rows(c.env.DB, `SELECT * FROM payments WHERE order_id IN (${orderMarks})`, ...orderIds) : [], booking ? await rows(c.env.DB, "SELECT * FROM payments WHERE booking_id = ?", booking.id) : []));
    const redemptions = unique((sessionId ? await rows(c.env.DB, "SELECT * FROM coupon_redemptions WHERE session_id = ?", sessionId) : []).concat(orderIds.length ? await rows(c.env.DB, `SELECT * FROM coupon_redemptions WHERE order_id IN (${orderMarks})`, ...orderIds) : []));
    const ledger = unique((receiptIds.length ? await rows(c.env.DB, `SELECT * FROM loyalty_ledger WHERE receipt_id IN (${marks(receiptIds.length)})`, ...receiptIds) : []).concat(sessionId ? await rows(c.env.DB, "SELECT * FROM loyalty_ledger WHERE session_id = ?", sessionId) : [], orderIds.length ? await rows(c.env.DB, `SELECT * FROM loyalty_ledger WHERE order_id IN (${orderMarks})`, ...orderIds) : [], booking ? await rows(c.env.DB, "SELECT * FROM loyalty_ledger WHERE booking_id = ?", booking.id) : []));
    const customerIds = new Set;
    for (const row of ledger)
      if (typeof row.customer_id === "string")
        customerIds.add(row.customer_id);
    for (const row of receipts)
      if (typeof row.loyalty_customer_id === "string")
        customerIds.add(row.loyalty_customer_id);
    const customers = [...customerIds];
    const cards = [];
    for (const row of customers.length ? await rows(c.env.DB, `SELECT id, stamps, lifetime_stamps, rewards, lifetime_spend_minor
             FROM loyalty_customers WHERE id IN (${marks(customers.length)})`, ...customers) : [])
      cards.push({
        id: String(row.id),
        stamps: Number(row.stamps ?? 0),
        lifetime_stamps: Number(row.lifetime_stamps ?? 0),
        rewards: Number(row.rewards ?? 0),
        lifetime_spend_minor: Number(row.lifetime_spend_minor ?? 0)
      });
    const deltas = new Map;
    const deltaFor = (customerId) => {
      let entry = deltas.get(customerId);
      if (!entry) {
        entry = { points: 0, rewards: 0, spend: 0 };
        deltas.set(customerId, entry);
      }
      return entry;
    };
    for (const row of ledger) {
      if (typeof row.customer_id !== "string")
        continue;
      const entry = deltaFor(row.customer_id);
      if (row.kind === "stamp")
        entry.points += stampPoints(row, session, booking);
      else if (row.kind === "redeem")
        entry.rewards += 1;
    }
    for (const row of receipts)
      if (typeof row.loyalty_customer_id === "string")
        deltaFor(row.loyalty_customer_id).spend += Number(row.total_minor ?? 0);
    const couponCounts = new Map;
    for (const row of redemptions) {
      if (row.voided_at || typeof row.coupon_id !== "string")
        continue;
      couponCounts.set(row.coupon_id, (couponCounts.get(row.coupon_id) ?? 0) + 1);
    }
    const coupons = [...couponCounts].map(([couponId, redeemed]) => ({ id: couponId, redeemed }));
    const inventory = orderItems.filter((item) => item.status === "active" && Number(item.stock_taken) === 1 && typeof item.product_id === "string" && Number(item.qty) > 0).map((item) => ({
      productId: String(item.product_id),
      qty: Number(item.qty),
      unitCostMicros: Number(item.unit_cost_micros ?? 0),
      orderItemId: String(item.id),
      refId: `${String(receipt.id)}:${String(item.id)}`
    }));
    const snapshot = {
      reason,
      receipts,
      session,
      sessionDevices,
      orders,
      orderItems,
      payments,
      redemptions,
      ledger,
      booking,
      bookingDevices,
      queueEntries,
      coupons,
      cards,
      inventory
    };
    const now = nowIso();
    const statements = [];
    const removeByIds = (table, list) => {
      if (!list.length)
        return;
      statements.push(c.env.DB.prepare(`DELETE FROM ${table} WHERE id IN (${marks(list.length)})`).bind(...list.map((row) => String(row.id))));
    };
    removeByIds("loyalty_ledger", ledger);
    removeByIds("coupon_redemptions", redemptions);
    removeByIds("payments", payments);
    if (orderIds.length)
      statements.push(c.env.DB.prepare(`DELETE FROM order_items WHERE order_id IN (${orderMarks})`).bind(...orderIds));
    removeByIds("receipts", receipts);
    if (orderIds.length)
      statements.push(c.env.DB.prepare(`DELETE FROM orders WHERE id IN (${orderMarks})`).bind(...orderIds));
    if (sessionId)
      statements.push(c.env.DB.prepare("DELETE FROM session_devices WHERE session_id = ?").bind(sessionId), c.env.DB.prepare("UPDATE queue_entries SET session_id = NULL, updated_at = ? WHERE session_id = ?").bind(now, sessionId), c.env.DB.prepare("DELETE FROM play_sessions WHERE id = ?").bind(sessionId));
    if (booking)
      statements.push(c.env.DB.prepare("DELETE FROM booking_devices WHERE booking_id = ?").bind(booking.id), c.env.DB.prepare("DELETE FROM bookings WHERE id = ?").bind(booking.id));
    for (const [customerId, delta] of deltas)
      statements.push(c.env.DB.prepare(`UPDATE loyalty_customers
              SET stamps = MAX(0, stamps - ?), lifetime_stamps = MAX(0, lifetime_stamps - ?),
                  rewards = MAX(0, rewards + ?),
                  lifetime_spend_minor = MAX(0, lifetime_spend_minor - ?), updated_at = ?
            WHERE id = ?`).bind(delta.points, delta.points, delta.rewards, delta.spend, now, customerId));
    for (const coupon of coupons)
      statements.push(c.env.DB.prepare("UPDATE coupons SET used_count = MAX(0, used_count - ?), updated_at = ? WHERE id = ?").bind(coupon.redeemed, now, coupon.id));
    try {
      await c.env.DB.batch(statements);
    } catch (error) {
      console.error("receipt delete failed", error);
      return fail(c, 409, "receipt_delete", "Could not delete the receipt. Please retry.");
    }
    for (const entry of inventory)
      await returnToStock(c.env.DB, {
        productId: entry.productId,
        qty: entry.qty,
        unitCostMicros: entry.unitCostMicros,
        kind: "delete_receipt",
        refType: "receipt_item",
        refId: entry.refId,
        actorId: c.get("staff").id,
        note: reason ?? "Receipt deleted",
        at: now
      });
    await audit(c, "receipt.delete", "receipts", id, snapshot, {
      removed: true,
      number: receipt.number,
      reason
    });
    return c.json({ removed: true, number: receipt.number });
  });
}
async function receiptUndoRestock(db, snapshot, actorId) {
  for (const entry of snapshot.inventory ?? []) {
    const product = await loadStockProduct(db, entry.productId);
    if (!product || !Number(product.track_stock))
      continue;
    const existing = await db.prepare(`SELECT 1 AS n FROM inventory_movements
          WHERE kind = 'restore' AND ref_type = 'receipt_item' AND ref_id = ? AND product_id = ?`).bind(entry.refId, entry.productId).first();
    if (existing)
      continue;
    const at = nowIso();
    const updated = await db.prepare(`UPDATE products SET stock_qty = stock_qty - ?, updated_at = ?
          WHERE id = ? AND track_stock = 1 AND stock_qty >= ?`).bind(entry.qty, at, entry.productId, entry.qty).run();
    if (!updated.meta.changes)
      continue;
    const fresh = await loadStockProduct(db, entry.productId);
    const after = Number(fresh?.stock_qty ?? 0);
    const unitCost = Number(fresh?.avg_cost_micros ?? entry.unitCostMicros);
    try {
      await db.prepare(`INSERT INTO inventory_movements
             (id, product_id, kind, qty_delta, unit_cost_micros, value_delta_minor, qty_after,
              stock_qty_before, avg_cost_before_micros, avg_cost_after_micros, ref_type, ref_id,
              note, actor_id, created_at)
           VALUES (?, ?, 'restore', ?, ?, ?, ?, ?, ?, ?, 'receipt_item', ?, ?, ?, ?)`).bind(crypto.randomUUID(), entry.productId, -entry.qty, unitCost, -microsToMinor(entry.qty, unitCost), after, after + entry.qty, unitCost, unitCost, entry.refId, "Undo receipt delete", actorId, at).run();
    } catch (error) {
      console.error("receipt undo restock movement failed", error);
    }
  }
}

// src/worker/queue.ts
var baseSelect2 = `
  SELECT q.id, q.name, q.phone, q.party_size, q.notes, q.status, q.session_id,
         q.created_by, q.created_at, q.updated_at, q.seated_at,
         q.loyalty_customer_id, lc.card_code AS loyalty_card_code,
         q.device_id, d.label AS device_label,
         lc.name AS loyalty_customer_name, s.full_name AS staff_name
    FROM queue_entries q
    LEFT JOIN loyalty_customers lc ON lc.id = q.loyalty_customer_id
    LEFT JOIN devices d ON d.id = q.device_id
    JOIN staff s ON s.id = q.created_by`;
var entryView = (row, ticket) => ({
  id: row.id,
  ticket,
  name: row.name,
  phone: row.phone,
  partySize: Number(row.party_size ?? 1),
  notes: row.notes,
  status: row.status,
  loyaltyCard: row.loyalty_customer_id ? {
    customerId: row.loyalty_customer_id,
    cardCode: row.loyalty_card_code ?? "",
    customerName: row.loyalty_customer_name ?? ""
  } : null,
  device: row.device_id ? { id: row.device_id, label: row.device_label ?? "" } : null,
  createdAt: row.created_at,
  seatedAt: row.seated_at,
  sessionId: row.session_id,
  addedBy: row.staff_name
});
async function ticketOf(db, createdAt) {
  const row = await db.prepare(`SELECT COUNT(*) AS n FROM queue_entries
        WHERE status = 'waiting' AND created_at < ?`).bind(createdAt).first();
  return Number(row?.n ?? 0) + 1;
}
function draftOf(body, before) {
  const text = (value, previous) => (value === undefined ? previous ?? "" : typeof value === "string" ? value : "").trim();
  const name = text(body.name, before?.name);
  const phone = text(body.phone, before?.phone);
  const notes = text(body.notes, before?.notes);
  const partySize = Number(body.partySize ?? before?.party_size ?? 1);
  if (name.length < 2 || name.length > 80)
    return { ok: false, code: "queue_name", message: "Enter the customer name." };
  if (phone.length > 30 || phone && !/^[+\d\s()-]{3,30}$/.test(phone))
    return { ok: false, code: "queue_phone", message: "Enter a valid phone number." };
  if (notes.length > 300)
    return { ok: false, code: "queue_notes", message: "Keep the note under 300 characters." };
  if (!Number.isInteger(partySize) || partySize < 1 || partySize > 30)
    return { ok: false, code: "queue_party", message: "Party size must be between 1 and 30." };
  return { ok: true, draft: { name, phone: phone || null, partySize, notes: notes || null } };
}
async function cardFor(db, settings, value) {
  const code = normalizeCard(value);
  if (!code)
    return { ok: true, card: null };
  if (!loyaltyProgram(settings).enabled)
    return {
      ok: false,
      status: 409,
      code: "loyalty_disabled",
      message: "Enable the loyalty program first."
    };
  const card = await loadCustomerByCode(db, code);
  if (!card)
    return { ok: false, status: 404, code: "loyalty_card", message: "No loyalty card matches that code." };
  if (card.status !== "active")
    return { ok: false, status: 409, code: "loyalty_blocked", message: "This loyalty card is blocked." };
  return { ok: true, card };
}
async function deviceFor(db, value) {
  const id = typeof value === "string" ? value.trim() : "";
  if (!id)
    return { ok: true, device: null };
  const row = await db.prepare("SELECT id, label FROM devices WHERE id = ? AND deleted_at IS NULL").bind(id).first();
  if (!row)
    return { ok: false, code: "queue_device", message: "That device does not exist." };
  return { ok: true, device: row };
}
function registerQueue(app) {
  app.get("/api/queue", async (c) => {
    const settings = await getSettings(c.env.DB);
    if (!settings)
      return fail(c, 503, "settings", "Settings are missing.");
    const rows2 = await c.env.DB.prepare(`${baseSelect2} WHERE q.status = 'waiting' ORDER BY q.created_at`).all();
    const entries = (rows2.results ?? []).map((row, index) => entryView(row, index + 1));
    const todayStart = dayStart(settings, localDate(settings));
    const seated = await c.env.DB.prepare(`SELECT COUNT(*) AS n FROM queue_entries WHERE status = 'seated' AND seated_at >= ?`).bind(todayStart.toISOString()).first();
    const deviceRows = await c.env.DB.prepare(`SELECT d.id, d.label, t.code AS type_code,
              EXISTS (
                SELECT 1 FROM session_devices sd
                 WHERE sd.device_id = d.id AND sd.released_at IS NULL
              ) AS busy
         FROM devices d JOIN device_types t ON t.id = d.device_type_id
        WHERE d.deleted_at IS NULL AND d.status <> 'retired'
        ORDER BY t.sort_order, d.label`).all();
    return c.json({
      entries,
      seatedToday: Number(seated?.n ?? 0),
      loyaltyEnabled: loyaltyProgram(settings).enabled,
      devices: (deviceRows.results ?? []).map((device) => ({
        id: device.id,
        label: device.label,
        typeCode: device.type_code,
        busy: Number(device.busy) === 1
      }))
    });
  });
  app.post("/api/queue", async (c) => {
    const staff = c.get("staff");
    const settings = await getSettings(c.env.DB);
    if (!settings)
      return fail(c, 503, "settings", "Settings are missing.");
    const body = await c.req.json().catch(() => null);
    if (!body)
      return fail(c, 400, "body", "Send the entry details.");
    const draft = draftOf(body);
    if (!draft.ok)
      return fail(c, 400, draft.code, draft.message);
    const card = await cardFor(c.env.DB, settings, body.loyaltyCode);
    if (!card.ok)
      return fail(c, card.status, card.code, card.message);
    const device = await deviceFor(c.env.DB, body.deviceId);
    if (!device.ok)
      return fail(c, 400, device.code, device.message);
    const id = crypto.randomUUID();
    const now = nowIso();
    await c.env.DB.prepare(`INSERT INTO queue_entries
         (id, name, phone, party_size, notes, loyalty_customer_id, device_id,
          status, created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'waiting', ?, ?, ?)`).bind(id, draft.draft.name, draft.draft.phone, draft.draft.partySize, draft.draft.notes, card.card?.id ?? null, device.device?.id ?? null, staff.id, now, now).run();
    await audit(c, "queue.create", "queue_entries", id, null, {
      name: draft.draft.name,
      phone: draft.draft.phone,
      partySize: draft.draft.partySize,
      loyalty: card.card?.card_code ?? null,
      device: device.device?.label ?? null
    });
    const row = await c.env.DB.prepare(`${baseSelect2} WHERE q.id = ?`).bind(id).first();
    return c.json({ entry: row ? entryView(row, await ticketOf(c.env.DB, row.created_at)) : null }, 201);
  });
  app.patch("/api/queue/:id", async (c) => {
    const id = c.req.param("id");
    const settings = await getSettings(c.env.DB);
    if (!settings)
      return fail(c, 503, "settings", "Settings are missing.");
    const row = await c.env.DB.prepare(`${baseSelect2} WHERE q.id = ?`).bind(id).first();
    if (!row)
      return fail(c, 404, "queue", "Waiting-list entry not found.");
    if (row.status !== "waiting")
      return fail(c, 409, "queue_status", "A seated customer can no longer be edited.");
    const body = await c.req.json().catch(() => null);
    if (!body)
      return fail(c, 400, "body", "Send the entry details.");
    const draft = draftOf(body, row);
    if (!draft.ok)
      return fail(c, 400, draft.code, draft.message);
    let loyaltyCustomerId = row.loyalty_customer_id;
    if (body.loyaltyCode !== undefined) {
      const card = await cardFor(c.env.DB, settings, body.loyaltyCode);
      if (!card.ok)
        return fail(c, card.status, card.code, card.message);
      loyaltyCustomerId = card.card?.id ?? null;
    }
    let deviceId = row.device_id;
    if (body.deviceId !== undefined) {
      const device = await deviceFor(c.env.DB, body.deviceId);
      if (!device.ok)
        return fail(c, 400, device.code, device.message);
      deviceId = device.device?.id ?? null;
    }
    await c.env.DB.prepare(`UPDATE queue_entries
          SET name = ?, phone = ?, party_size = ?, notes = ?,
              loyalty_customer_id = ?, device_id = ?, updated_at = ?
        WHERE id = ? AND status = 'waiting'`).bind(draft.draft.name, draft.draft.phone, draft.draft.partySize, draft.draft.notes, loyaltyCustomerId, deviceId, nowIso(), id).run();
    await audit(c, "queue.update", "queue_entries", id, {
      name: row.name,
      phone: row.phone,
      partySize: Number(row.party_size),
      notes: row.notes,
      device: row.device_label
    }, {
      name: draft.draft.name,
      phone: draft.draft.phone,
      partySize: draft.draft.partySize,
      notes: draft.draft.notes,
      loyalty: loyaltyCustomerId,
      device: deviceId
    });
    const updated = await c.env.DB.prepare(`${baseSelect2} WHERE q.id = ?`).bind(id).first();
    return c.json({
      entry: updated ? entryView(updated, await ticketOf(c.env.DB, updated.created_at)) : null
    });
  });
  app.delete("/api/queue/:id", async (c) => {
    const id = c.req.param("id");
    const row = await c.env.DB.prepare(`${baseSelect2} WHERE q.id = ?`).bind(id).first();
    if (!row)
      return fail(c, 404, "queue", "Waiting-list entry not found.");
    if (row.status !== "waiting")
      return fail(c, 409, "queue_status", "A seated customer is kept as history.");
    await c.env.DB.prepare(`DELETE FROM queue_entries WHERE id = ? AND status = 'waiting'`).bind(id).run();
    await audit(c, "queue.remove", "queue_entries", id, { name: row.name, phone: row.phone, partySize: Number(row.party_size), notes: row.notes }, null);
    return c.json({ ok: true });
  });
}

// src/worker/staffAdmin.ts
var EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
var USERNAME_RE = /^[a-z0-9][a-z0-9._-]{2,31}$/;
var PIN_RE = /^\d{4,8}$/;
var PHONE_RE = /^[+\d\s()-]{3,30}$/;
var STATUSES = ["active", "suspended", "archived"];
var isOwner = (staff) => staff.role === "superadmin";
var staffSelect = `
  SELECT s.id, s.full_name, s.role, s.login_kind, s.email, s.username,
         s.password_hash, s.pin_hash, s.phone, s.status, s.failed_attempts,
         s.locked_until, s.last_login_at, s.created_at,
         (SELECT COUNT(*) FROM staff_sessions ss
           WHERE ss.staff_id = s.id AND ss.revoked_at IS NULL AND ss.expires_at > ?) AS live_sessions
    FROM staff s`;
var staffView = (row, now) => ({
  id: row.id,
  fullName: row.full_name,
  role: row.role,
  loginKind: row.login_kind,
  email: row.email,
  username: row.username,
  phone: row.phone,
  status: row.status,
  lastLoginAt: row.last_login_at,
  locked: Boolean(row.locked_until && row.locked_until > now),
  liveSessions: Number(row.live_sessions ?? 0),
  createdAt: row.created_at
});
var summary = (row) => ({
  fullName: row.full_name,
  role: row.role,
  loginKind: row.login_kind,
  email: row.email,
  username: row.username,
  phone: row.phone,
  status: row.status
});
async function loadStaff(db, id, now) {
  const row = await db.prepare(`${staffSelect} WHERE s.id = ? AND s.deleted_at IS NULL`).bind(now, id).first();
  return row ? staffView(row, now) : null;
}
async function taken(db, column, value, excludeId) {
  const row = await db.prepare(`SELECT id FROM staff WHERE ${column} = ? AND deleted_at IS NULL
        ${excludeId ? "AND id <> ?" : ""}`).bind(...excludeId ? [value, excludeId] : [value]).first();
  return Boolean(row);
}
function registerStaffAdmin(app) {
  app.get("/api/admin/staff", async (c) => {
    if (!canManage(c.get("staff")))
      return fail(c, 403, "role", "Only an admin can see staff.");
    const now = nowIso();
    const rows2 = await c.env.DB.prepare(`${staffSelect}
        WHERE s.deleted_at IS NULL
        ORDER BY CASE s.role WHEN 'superadmin' THEN 0 WHEN 'admin' THEN 1 ELSE 2 END,
                 s.full_name COLLATE NOCASE`).bind(now).all();
    return c.json({ staff: (rows2.results ?? []).map((row) => staffView(row, now)) });
  });
  app.post("/api/admin/staff", async (c) => {
    const actor = c.get("staff");
    if (!canManage(actor))
      return fail(c, 403, "role", "Only an admin can add staff.");
    const body = await c.req.json().catch(() => null);
    if (!body)
      return fail(c, 400, "body", "Send the staff details.");
    const role = body.role === "admin" ? "admin" : body.role === "employee" ? "employee" : null;
    if (!role)
      return fail(c, 400, "role", "Choose admin or employee.");
    if (role === "admin" && !isOwner(actor))
      return fail(c, 403, "role", "Only the owner can add an admin.");
    const fullName = typeof body.fullName === "string" ? body.fullName.trim() : "";
    const phone = typeof body.phone === "string" ? body.phone.trim() : "";
    if (fullName.length < 2 || fullName.length > 80)
      return fail(c, 400, "name", "Enter the staff name.");
    if (phone && (phone.length > 30 || !PHONE_RE.test(phone)))
      return fail(c, 400, "phone", "Enter a valid phone number.");
    let loginKind = "email";
    let email = null;
    let username = null;
    let passwordHash = null;
    let pinHash = null;
    if (role === "admin") {
      const candidate = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
      const password = typeof body.password === "string" ? body.password : "";
      if (!EMAIL_RE.test(candidate) || candidate.length > 160)
        return fail(c, 400, "email", "Enter a valid e-mail address for the admin.");
      if (password.length < 8 || password.length > 200)
        return fail(c, 400, "password", "Use at least 8 characters.");
      if (await taken(c.env.DB, "email", candidate, null))
        return fail(c, 409, "email_taken", "That e-mail is already used by another account.");
      email = candidate;
      passwordHash = await hashSecret(password);
    } else {
      loginKind = "username";
      const candidate = typeof body.username === "string" ? body.username.trim().toLowerCase() : "";
      const pin = typeof body.pin === "string" ? body.pin : "";
      if (!USERNAME_RE.test(candidate))
        return fail(c, 400, "username", "Use 3 to 32 lowercase letters, digits, dot, dash or underscore.");
      if (!PIN_RE.test(pin))
        return fail(c, 400, "pin", "The PIN is 4 to 8 digits.");
      if (await taken(c.env.DB, "username", candidate, null))
        return fail(c, 409, "username_taken", "That username is already used by another account.");
      username = candidate;
      pinHash = await hashSecret(pin);
    }
    const id = crypto.randomUUID();
    const now = nowIso();
    try {
      await c.env.DB.prepare(`INSERT INTO staff
           (id, full_name, role, login_kind, email, username, password_hash, pin_hash,
            phone, status, created_by, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?)`).bind(id, fullName, role, loginKind, email, username, passwordHash, pinHash, phone || null, actor.id, now, now).run();
    } catch {
      return fail(c, 409, "taken", "That e-mail or username is already used.");
    }
    await audit(c, "staff.create", "staff", id, null, {
      fullName,
      role,
      loginKind,
      email,
      username,
      phone: phone || null,
      status: "active"
    });
    return c.json({ staff: await loadStaff(c.env.DB, id, now) }, 201);
  });
  app.patch("/api/admin/staff/:id", async (c) => {
    const actor = c.get("staff");
    if (!canManage(actor))
      return fail(c, 403, "role", "Only an admin can change staff.");
    const id = c.req.param("id");
    const target = await c.env.DB.prepare("SELECT * FROM staff WHERE id = ? AND deleted_at IS NULL").bind(id).first();
    if (!target)
      return fail(c, 404, "staff", "Staff member not found.");
    if (target.role === "superadmin")
      return fail(c, 409, "owner_locked", "The owner account cannot be changed from here.");
    if (target.id === actor.id)
      return fail(c, 409, "self_edit", "Your own account cannot be changed from here.");
    if (!isOwner(actor) && target.role !== "employee")
      return fail(c, 403, "role", "An admin cannot change another admin.");
    const body = await c.req.json().catch(() => null);
    if (!body)
      return fail(c, 400, "body", "Send the changes.");
    const now = nowIso();
    const fullName = body.fullName === undefined ? target.full_name : String(body.fullName).trim();
    if (fullName.length < 2 || fullName.length > 80)
      return fail(c, 400, "name", "Enter the staff name.");
    const role = body.role === undefined ? target.role : body.role;
    if (role !== "admin" && role !== "employee")
      return fail(c, 400, "role", "Choose admin or employee.");
    if (!isOwner(actor) && role !== "employee")
      return fail(c, 403, "role", "An admin cannot grant admin access.");
    const status = body.status === undefined ? target.status : body.status;
    if (!STATUSES.includes(status))
      return fail(c, 400, "status", "Choose active, suspended or archived.");
    const phone = body.phone === undefined ? target.phone ?? "" : String(body.phone).trim();
    if (phone && (phone.length > 30 || !PHONE_RE.test(phone)))
      return fail(c, 400, "phone", "Enter a valid phone number.");
    const kindChanged = target.login_kind !== (role === "admin" ? "email" : "username");
    const password = typeof body.password === "string" && body.password ? body.password : null;
    const pin = typeof body.pin === "string" && body.pin ? body.pin : null;
    const sets = ["full_name = ?", "role = ?", "login_kind = ?", "phone = ?", "status = ?"];
    const values = [
      fullName,
      role,
      role === "admin" ? "email" : "username",
      phone || null,
      status
    ];
    let lockCleared = false;
    let secretReset = false;
    if (role === "admin") {
      const email = body.email === undefined ? target.login_kind === "email" ? target.email ?? "" : "" : String(body.email).trim().toLowerCase();
      if (!EMAIL_RE.test(email) || email.length > 160)
        return fail(c, 400, "email", "Enter a valid e-mail address for the admin.");
      if (await taken(c.env.DB, "email", email, id))
        return fail(c, 409, "email_taken", "That e-mail is already used by another account.");
      if (!password && (kindChanged || !target.password_hash))
        return fail(c, 400, "password", "Set a password when moving this account to an admin login.");
      sets.push("email = ?", "username = NULL", "pin_hash = NULL");
      values.push(email);
      if (password) {
        if (password.length < 8 || password.length > 200)
          return fail(c, 400, "password", "Use at least 8 characters.");
        sets.push("password_hash = ?");
        values.push(await hashSecret(password));
        secretReset = true;
      }
    } else {
      const username = body.username === undefined ? target.login_kind === "username" ? target.username ?? "" : "" : String(body.username).trim().toLowerCase();
      if (!USERNAME_RE.test(username))
        return fail(c, 400, "username", "Use 3 to 32 lowercase letters, digits, dot, dash or underscore.");
      if (await taken(c.env.DB, "username", username, id))
        return fail(c, 409, "username_taken", "That username is already used by another account.");
      if (!pin && (kindChanged || !target.pin_hash))
        return fail(c, 400, "pin", "Set a PIN when moving this account to an employee login.");
      sets.push("username = ?", "email = NULL", "password_hash = NULL");
      values.push(username);
      if (pin) {
        if (!PIN_RE.test(pin))
          return fail(c, 400, "pin", "The PIN is 4 to 8 digits.");
        sets.push("pin_hash = ?");
        values.push(await hashSecret(pin));
        secretReset = true;
      }
    }
    if (secretReset || status === "active") {
      sets.push("failed_attempts = 0", "locked_until = NULL");
      lockCleared = true;
    }
    sets.push("updated_at = ?");
    values.push(now, id);
    const revokeSessions = status !== "active" || kindChanged || secretReset;
    const statements = [
      c.env.DB.prepare(`UPDATE staff SET ${sets.join(", ")} WHERE id = ?`).bind(...values)
    ];
    if (revokeSessions)
      statements.push(c.env.DB.prepare("UPDATE staff_sessions SET revoked_at = ? WHERE staff_id = ? AND revoked_at IS NULL").bind(now, id));
    try {
      await c.env.DB.batch(statements);
    } catch {
      return fail(c, 409, "staff_update", "Could not save the account. Check the login details.");
    }
    await audit(c, secretReset ? "staff.reset" : "staff.update", "staff", id, summary(target), {
      fullName,
      role,
      loginKind: role === "admin" ? "email" : "username",
      email: role === "admin" ? body.email === undefined ? target.email : body.email : null,
      username: role === "employee" ? body.username === undefined ? target.username : body.username : null,
      phone: phone || null,
      status,
      secretReset,
      lockCleared,
      sessionsRevoked: revokeSessions
    });
    return c.json({ staff: await loadStaff(c.env.DB, id, now) });
  });
  app.delete("/api/admin/staff/:id", async (c) => {
    const actor = c.get("staff");
    if (!isOwner(actor))
      return fail(c, 403, "role", "Only the owner can remove a staff account.");
    const id = c.req.param("id");
    const target = await c.env.DB.prepare("SELECT * FROM staff WHERE id = ? AND deleted_at IS NULL").bind(id).first();
    if (!target)
      return fail(c, 404, "staff", "Staff member not found.");
    if (target.role === "superadmin")
      return fail(c, 409, "owner_locked", "The owner account cannot be removed.");
    if (target.id === actor.id)
      return fail(c, 409, "self_delete", "Your own account cannot be removed.");
    const body = await c.req.json().catch(() => null);
    const reason = typeof body?.reason === "string" && body.reason.trim() ? body.reason.trim().slice(0, 200) : null;
    const snapshot = {
      id: target.id,
      fullName: target.full_name,
      role: target.role,
      loginKind: target.login_kind,
      email: target.email,
      username: target.username,
      phone: target.phone,
      status: target.status
    };
    const now = nowIso();
    const retired = `deleted.${target.id}`;
    const statements = [
      c.env.DB.prepare(`UPDATE staff
            SET deleted_at = ?, status = 'archived',
                email = CASE WHEN email IS NULL THEN NULL ELSE ? END,
                username = CASE WHEN username IS NULL THEN NULL ELSE ? END,
                failed_attempts = 0, locked_until = NULL, updated_at = ?
          WHERE id = ?`).bind(now, retired, retired, now, target.id),
      c.env.DB.prepare("UPDATE staff_sessions SET revoked_at = ? WHERE staff_id = ? AND revoked_at IS NULL").bind(now, target.id)
    ];
    try {
      await c.env.DB.batch(statements);
    } catch (error) {
      console.error("staff delete failed", error);
      return fail(c, 409, "staff_delete", "Could not remove the account. Please retry.");
    }
    await audit(c, "staff.delete", "staff", target.id, snapshot, {
      removed: true,
      reason,
      loginKind: target.login_kind
    });
    return c.json({ removed: true, id: target.id });
  });
}

// src/worker/menu.ts
var MAX_PRICE_MINOR2 = 1e8;
var productView = (row) => ({
  id: row.id,
  name: row.name,
  priceMinor: row.price_minor,
  available: Boolean(row.available),
  categoryId: row.category_id,
  category: row.category ?? ""
});
function registerMenu(app) {
  app.get("/api/admin/menu", async (c) => {
    if (!canManage(c.get("staff")))
      return fail(c, 403, "role", "Only an admin can manage the menu.");
    const [settings, categories, products] = await Promise.all([
      getSettings(c.env.DB),
      c.env.DB.prepare("SELECT id, name, name_en, kind, active, sort_order FROM product_categories ORDER BY sort_order, name").all(),
      c.env.DB.prepare(`SELECT p.id, p.category_id, p.name, p.price_minor, p.available, p.sort_order,
                c.name AS category
           FROM products p
           JOIN product_categories c ON c.id = p.category_id
          WHERE p.deleted_at IS NULL
          ORDER BY p.sort_order, p.name COLLATE NOCASE`).all()
    ]);
    const rows2 = products.results ?? [];
    const counts = new Map;
    for (const product of rows2)
      counts.set(product.category_id, (counts.get(product.category_id) ?? 0) + 1);
    return c.json({
      categories: (categories.results ?? []).map((category) => ({
        id: category.id,
        name: category.name,
        nameEn: category.name_en,
        kind: category.kind,
        active: Boolean(category.active),
        count: counts.get(category.id) ?? 0
      })),
      products: rows2.map(productView),
      currency: {
        symbol: settings?.currency_symbol ?? "ل.س",
        decimals: settings?.currency_decimals ?? 0
      }
    });
  });
  app.patch("/api/admin/menu/order", async (c) => {
    if (!canManage(c.get("staff")))
      return fail(c, 403, "role", "Only an admin can reorder menu items.");
    const body = await c.req.json().catch(() => null);
    const ids = Array.isArray(body?.ids) ? body.ids : null;
    if (!ids || ids.length > 500 || ids.some((id) => typeof id !== "string"))
      return fail(c, 400, "order", "Send the item ids in their new order.");
    const current = await c.env.DB.prepare(`SELECT id, name FROM products
        WHERE deleted_at IS NULL
        ORDER BY sort_order, name COLLATE NOCASE`).all();
    const rows2 = current.results ?? [];
    if (!rows2.length)
      return fail(c, 404, "menu", "The menu has no items yet.");
    const known = new Set(rows2.map((row) => row.id));
    const seen = new Set(ids);
    if (seen.size !== ids.length || ids.length !== rows2.length || !ids.every((id) => known.has(id)))
      return fail(c, 409, "order", "The menu changed. Reload it and try again.");
    const now = nowIso();
    await c.env.DB.batch(ids.map((id, index) => c.env.DB.prepare("UPDATE products SET sort_order = ?, updated_at = ? WHERE id = ?").bind(index, now, id)));
    const nameOf = new Map(rows2.map((row) => [row.id, row.name]));
    await audit(c, "menu.reorder", "products", "menu", { order: rows2.map((row) => row.name) }, { order: ids.map((id) => nameOf.get(id)) });
    return c.json({ ok: true });
  });
  app.post("/api/admin/products", async (c) => {
    if (!canManage(c.get("staff")))
      return fail(c, 403, "role", "Only an admin can add menu items.");
    const body = await c.req.json().catch(() => null);
    if (!body)
      return fail(c, 400, "body", "Send the product details.");
    const name = typeof body.name === "string" ? body.name.trim() : "";
    const categoryId = typeof body.categoryId === "string" ? body.categoryId : "";
    const priceMinor = Number(body.priceMinor);
    const available = body.available === undefined ? 1 : body.available ? 1 : 0;
    if (name.length < 1 || name.length > 80)
      return fail(c, 400, "name", "Enter the item name.");
    if (!Number.isInteger(priceMinor) || priceMinor < 0 || priceMinor > MAX_PRICE_MINOR2)
      return fail(c, 400, "price", "Enter a valid price.");
    const category = await c.env.DB.prepare("SELECT id FROM product_categories WHERE id = ?").bind(categoryId).first();
    if (!category)
      return fail(c, 404, "category", "Category not found.");
    const id = crypto.randomUUID();
    const now = nowIso();
    await c.env.DB.prepare(`INSERT INTO products
         (id, category_id, name, price_minor, available, taxable, sort_order, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 1,
         (SELECT COALESCE(MAX(sort_order), 0) + 1 FROM products WHERE deleted_at IS NULL), ?, ?)`).bind(id, categoryId, name, priceMinor, available, now, now).run();
    await audit(c, "product.create", "products", id, null, {
      name,
      categoryId,
      priceMinor,
      available: Boolean(available)
    });
    const row = await c.env.DB.prepare("SELECT id, category_id, name, price_minor, available, sort_order FROM products WHERE id = ?").bind(id).first();
    return c.json({ product: row ? productView(row) : null }, 201);
  });
  app.patch("/api/admin/products/:id", async (c) => {
    if (!canManage(c.get("staff")))
      return fail(c, 403, "role", "Only an admin can edit menu items.");
    const id = c.req.param("id");
    const before = await c.env.DB.prepare("SELECT id, category_id, name, price_minor, available, sort_order FROM products WHERE id = ? AND deleted_at IS NULL").bind(id).first();
    if (!before)
      return fail(c, 404, "product", "Menu item not found.");
    const body = await c.req.json().catch(() => null);
    if (!body)
      return fail(c, 400, "body", "Send the changes.");
    const name = body.name === undefined ? before.name : String(body.name).trim();
    const categoryId = body.categoryId === undefined ? before.category_id : String(body.categoryId);
    const priceMinor = body.priceMinor === undefined ? before.price_minor : Number(body.priceMinor);
    const available = body.available === undefined ? before.available : body.available ? 1 : 0;
    if (name.length < 1 || name.length > 80)
      return fail(c, 400, "name", "Enter the item name.");
    if (!Number.isInteger(priceMinor) || priceMinor < 0 || priceMinor > MAX_PRICE_MINOR2)
      return fail(c, 400, "price", "Enter a valid price.");
    if (categoryId !== before.category_id) {
      const category = await c.env.DB.prepare("SELECT id FROM product_categories WHERE id = ?").bind(categoryId).first();
      if (!category)
        return fail(c, 404, "category", "Category not found.");
    }
    await c.env.DB.prepare(`UPDATE products
          SET name = ?, category_id = ?, price_minor = ?, available = ?, updated_at = ?
        WHERE id = ?`).bind(name, categoryId, priceMinor, available, nowIso(), id).run();
    await audit(c, "product.update", "products", id, productView(before), {
      name,
      categoryId,
      priceMinor,
      available: Boolean(available)
    });
    const row = await c.env.DB.prepare("SELECT id, category_id, name, price_minor, available, sort_order FROM products WHERE id = ?").bind(id).first();
    return c.json({ product: row ? productView(row) : null });
  });
  app.delete("/api/admin/products/:id", async (c) => {
    if (!canManage(c.get("staff")))
      return fail(c, 403, "role", "Only an admin can remove menu items.");
    const id = c.req.param("id");
    const before = await c.env.DB.prepare("SELECT id, category_id, name, price_minor, available, sort_order FROM products WHERE id = ? AND deleted_at IS NULL").bind(id).first();
    if (!before)
      return fail(c, 404, "product", "Menu item not found.");
    const now = nowIso();
    await c.env.DB.prepare("UPDATE products SET deleted_at = ?, available = 0, updated_at = ? WHERE id = ?").bind(now, now, id).run();
    await audit(c, "product.delete", "products", id, productView(before), null);
    return c.json({ removed: true });
  });
}

// src/worker/orders.ts
var KINDS = ["counter", "takeaway"];
var MAX_PRICE_MINOR3 = 1e8;
async function loadOrder(db, id) {
  return db.prepare(`SELECT o.id, o.kind, o.status, o.table_id,
              ${isoStampSql("o.created_at")} AS created_at, o.settled_at,
              o.subtotal_minor, o.order_discount_minor, o.tax_minor, o.total_minor,
              o.paid_minor, ct.name AS table_name, s.full_name AS created_by_name
         FROM orders o
         LEFT JOIN cafe_tables ct ON ct.id = o.table_id
         JOIN staff s ON s.id = o.created_by
        WHERE o.id = ?`).bind(id).first();
}
async function recomputeOrder(db, orderId) {
  const sums = await db.prepare(`SELECT COALESCE(SUM(line_total_minor), 0) AS subtotal
         FROM order_items WHERE order_id = ? AND status = 'active'`).bind(orderId).first();
  const head = await db.prepare("SELECT order_discount_minor, tax_minor FROM orders WHERE id = ?").bind(orderId).first();
  const subtotal = Number(sums?.subtotal ?? 0);
  const discount = Math.min(Number(head?.order_discount_minor ?? 0), subtotal);
  const tax = Number(head?.tax_minor ?? 0);
  const total = Math.max(0, subtotal - discount + tax);
  await db.prepare(`UPDATE orders SET subtotal_minor = ?, order_discount_minor = ?, total_minor = ?,
         updated_at = ? WHERE id = ?`).bind(subtotal, discount, total, nowIso(), orderId).run();
  return { subtotal, discount, tax, total };
}
async function activeCoupon(db, orderId) {
  return db.prepare(`SELECT cr.id AS redemption_id, c.*
         FROM coupon_redemptions cr
         JOIN coupons c ON c.id = cr.coupon_id
        WHERE cr.order_id = ? AND cr.voided_at IS NULL
        LIMIT 1`).bind(orderId).first();
}
async function releaseRedemption(db, redemptionId, couponId) {
  const now = nowIso();
  await db.batch([
    db.prepare("UPDATE coupon_redemptions SET voided_at = ? WHERE id = ?").bind(now, redemptionId),
    db.prepare("UPDATE coupons SET used_count = MAX(0, used_count - 1) WHERE id = ?").bind(couponId)
  ]);
}
async function refreshOrderCoupon(db, orderId, today) {
  const applied = await activeCoupon(db, orderId);
  if (!applied) {
    await recomputeOrder(db, orderId);
    return;
  }
  const evaluation = await evaluateOrderCoupon(db, applied, orderId, today, {
    alreadyApplied: true
  });
  if (!evaluation.ok) {
    await releaseRedemption(db, applied.redemption_id, applied.id);
    await db.prepare("UPDATE orders SET order_discount_minor = 0 WHERE id = ?").bind(orderId).run();
    await recomputeOrder(db, orderId);
    return;
  }
  await db.prepare(`UPDATE coupon_redemptions SET amount_minor = ?, lines_json = ? WHERE id = ?`).bind(evaluation.amountMinor, JSON.stringify(evaluation.lines), applied.redemption_id).run();
  await db.prepare("UPDATE orders SET order_discount_minor = ? WHERE id = ?").bind(evaluation.amountMinor, orderId).run();
  await recomputeOrder(db, orderId);
}
var itemView2 = (row) => ({
  id: row.id,
  seq: row.seq,
  name: row.name_snapshot,
  category: row.category_snapshot,
  qty: row.qty,
  unitPriceMinor: row.unit_price_minor,
  lineTotalMinor: row.line_total_minor,
  status: row.status,
  voidReason: row.void_reason
});
async function board(db, staff, settings) {
  const today = localDate(settings);
  const [openOrders, items, recent, menu, tables, settledCount] = await Promise.all([
    db.prepare(`SELECT o.id, o.kind, o.status, o.table_id,
                ${isoStampSql("o.created_at")} AS created_at, o.settled_at,
                o.subtotal_minor, o.order_discount_minor, o.tax_minor, o.total_minor,
                o.paid_minor, ct.name AS table_name, s.full_name AS created_by_name
           FROM orders o
           LEFT JOIN cafe_tables ct ON ct.id = o.table_id
           JOIN staff s ON s.id = o.created_by
          WHERE o.kind IN ('counter','takeaway') AND o.status = 'open'
          ORDER BY created_at`).all(),
    db.prepare(`SELECT oi.id, oi.order_id, oi.seq, oi.name_snapshot, oi.category_snapshot,
                oi.qty, oi.unit_price_minor, oi.line_total_minor, oi.status, oi.void_reason
           FROM order_items oi
           JOIN orders o ON o.id = oi.order_id
          WHERE o.kind IN ('counter','takeaway') AND o.status = 'open'
          ORDER BY oi.order_id, oi.seq`).all(),
    db.prepare(`SELECT r.id AS receipt_id, r.number, r.total_minor, r.issued_at, r.voided_at,
                o.id AS order_id, o.kind, ct.name AS table_name, s.full_name AS issued_by
           FROM receipts r
           LEFT JOIN orders o ON o.id = r.order_id
           LEFT JOIN cafe_tables ct ON ct.id = o.table_id
           JOIN staff s ON s.id = r.issued_by
          WHERE r.kind = 'order' AND r.seq_date = ?
          ORDER BY r.issued_at DESC
          LIMIT 30`).bind(today).all(),
    db.prepare(`SELECT p.id, p.name, p.price_minor, p.category_id, c.name AS category
           FROM products p
           JOIN product_categories c ON c.id = p.category_id
          WHERE p.available = 1 AND p.deleted_at IS NULL AND c.active = 1
          ORDER BY p.sort_order, p.name COLLATE NOCASE`).all(),
    db.prepare(`SELECT id, name, zone FROM cafe_tables
          WHERE deleted_at IS NULL AND active = 1 ORDER BY sort_order, name`).all(),
    db.prepare(`SELECT COUNT(*) AS n FROM receipts WHERE kind = 'order' AND seq_date = ?`).bind(today).first()
  ]);
  const byOrder = new Map;
  for (const item of items.results ?? []) {
    const list = byOrder.get(item.order_id) ?? [];
    list.push(item);
    byOrder.set(item.order_id, list);
  }
  const coupons = await Promise.all((openOrders.results ?? []).map((order2) => activeCoupon(db, order2.id)));
  return {
    orders: (openOrders.results ?? []).map((order2, index) => ({
      id: order2.id,
      kind: order2.kind,
      status: order2.status,
      tableId: order2.table_id,
      tableName: order2.table_name,
      createdAt: order2.created_at,
      settledAt: order2.settled_at,
      createdBy: order2.created_by_name,
      itemsCount: (byOrder.get(order2.id) ?? []).filter((item) => item.status === "active").length,
      subtotalMinor: order2.subtotal_minor,
      discountMinor: order2.order_discount_minor,
      taxMinor: order2.tax_minor,
      totalMinor: order2.total_minor,
      paidMinor: order2.paid_minor,
      coupon: coupons[index] ? { code: coupons[index].code, amountMinor: order2.order_discount_minor } : null,
      items: (byOrder.get(order2.id) ?? []).map(itemView2)
    })),
    recent: (recent.results ?? []).map((row) => ({
      receiptId: row.receipt_id,
      number: row.number,
      orderId: row.order_id,
      kind: row.kind ?? "counter",
      tableName: row.table_name,
      totalMinor: row.total_minor,
      issuedAt: row.issued_at,
      issuedBy: row.issued_by,
      voidedAt: row.voided_at
    })),
    menu: (menu.results ?? []).map((product) => ({
      id: product.id,
      name: product.name,
      priceMinor: product.price_minor,
      categoryId: product.category_id,
      category: product.category
    })),
    tables: tables.results ?? [],
    currency: { symbol: settings.currency_symbol, decimals: settings.currency_decimals },
    counts: {
      open: (openOrders.results ?? []).length,
      settledToday: Number(settledCount?.n ?? 0)
    },
    canManage: canManage(staff)
  };
}
function registerOrders(app) {
  app.get("/api/orders", async (c) => {
    const settings = await getSettings(c.env.DB);
    if (!settings)
      return fail(c, 503, "settings", "Settings are missing.");
    return c.json(await board(c.env.DB, c.get("staff"), settings));
  });
  app.post("/api/orders", async (c) => {
    const staff = c.get("staff");
    const settings = await getSettings(c.env.DB);
    if (!settings)
      return fail(c, 503, "settings", "Settings are missing.");
    const body = await c.req.json().catch(() => null);
    const kind = KINDS.includes(body?.kind) ? body.kind : "counter";
    const tableId = typeof body?.tableId === "string" && body.tableId ? body.tableId : null;
    let tableLabel = "";
    if (kind === "counter" && tableId) {
      const table = await c.env.DB.prepare("SELECT id, name FROM cafe_tables WHERE id = ? AND deleted_at IS NULL AND active = 1").bind(tableId).first();
      if (!table)
        return fail(c, 404, "table", "Table not found or inactive.");
      tableLabel = table.name;
      const live = await c.env.DB.prepare(`SELECT id FROM play_sessions WHERE table_id = ? AND status = 'open'`).bind(tableId).first();
      if (live)
        return fail(c, 409, "table_live", "That table has an open play session; add the items to the session instead.");
    }
    const id = crypto.randomUUID();
    const now = nowIso();
    const statement = await legacyInsert(c.env.DB, "orders", ["id", "table_id", "kind", "status", "created_by", "created_at", "updated_at"], [id, kind === "counter" ? tableId : null, kind, "open", staff.id, now, now], { table_label: tableLabel, staff_id: staff.id, staff_name: staff.full_name });
    await statement.run();
    await audit(c, "order.create", "orders", id, null, { kind, tableId });
    return c.json({ id, board: await board(c.env.DB, staff, settings) }, 201);
  });
  app.post("/api/orders/:id/items", async (c) => {
    const staff = c.get("staff");
    const settings = await getSettings(c.env.DB);
    if (!settings)
      return fail(c, 503, "settings", "Settings are missing.");
    const order2 = await loadOrder(c.env.DB, c.req.param("id"));
    if (!order2)
      return fail(c, 404, "order", "Order not found.");
    if (order2.status !== "open")
      return fail(c, 409, "order_closed", "This order is closed.");
    const body = await c.req.json().catch(() => null);
    const qty = Number(body?.qty ?? 1);
    if (!Number.isInteger(qty) || qty < 1 || qty > 99)
      return fail(c, 400, "qty", "Quantity must be between 1 and 99.");
    const note = typeof body?.note === "string" ? body.note.trim().slice(0, 200) : null;
    let name = "";
    let price = 0;
    let category = null;
    let productId = null;
    if (typeof body?.productId === "string" && body.productId) {
      const product = await c.env.DB.prepare(`SELECT p.id, p.name, p.price_minor, c.name AS category
           FROM products p JOIN product_categories c ON c.id = p.category_id
          WHERE p.id = ? AND p.available = 1 AND p.deleted_at IS NULL`).bind(body.productId).first();
      if (!product)
        return fail(c, 404, "product", "That menu item is not available.");
      productId = product.id;
      name = product.name;
      price = product.price_minor;
      category = product.category;
    } else {
      if (!canManage(staff))
        return fail(c, 403, "role", "Only an admin can add a custom-priced item.");
      name = typeof body?.name === "string" ? body.name.trim() : "";
      price = Number(body?.unitPriceMinor);
      if (name.length < 1 || name.length > 80)
        return fail(c, 400, "name", "Enter the item name.");
      if (!Number.isInteger(price) || price < 0 || price > MAX_PRICE_MINOR3)
        return fail(c, 400, "price", "Enter a valid price.");
      category = "Custom";
    }
    const id = crypto.randomUUID();
    const now = nowIso();
    let stock = null;
    if (productId) {
      stock = await takeStockForSale(c.env.DB, {
        productId,
        qty,
        refType: "order_item",
        refId: id,
        actorId: staff.id,
        at: now
      });
      if (!stock.ok) {
        if (stock.code === "out_of_stock")
          return fail(c, 409, "out_of_stock", `Not enough stock for ${name}. Available: ${stock.available ?? 0}.`);
        return fail(c, 404, "product", "That menu item is not available.");
      }
    }
    const taken2 = stock && stock.ok ? stock : null;
    const lines = [
      c.env.DB.prepare(`INSERT INTO order_items
           (id, order_id, seq, product_id, name_snapshot, category_snapshot, qty,
            unit_price_minor, line_discount_minor, line_total_minor, note,
            status, added_by, created_at, updated_at,
            unit_cost_micros, cogs_minor, stock_taken)
         SELECT ?, ?, COALESCE(MAX(seq), 0) + 1, ?, ?, ?, ?, ?, 0, ?, ?, 'active', ?, ?, ?,
                ?, ?, ?
           FROM order_items WHERE order_id = ?`).bind(id, order2.id, productId, name, category, qty, price, price * qty, note, staff.id, now, now, taken2?.unitCostMicros ?? 0, taken2?.cogsMinor ?? 0, taken2?.stockTaken ? 1 : 0, order2.id)
    ];
    if (taken2?.statement)
      lines.push(taken2.statement);
    try {
      await c.env.DB.batch(lines);
    } catch (error) {
      if (taken2?.compensate)
        await taken2.compensate();
      console.error("order item add failed", error);
      return fail(c, 409, "item", "Could not add the item. Please retry.");
    }
    await refreshOrderCoupon(c.env.DB, order2.id, localDate(settings));
    await audit(c, "order.item_add", "order_items", id, null, {
      orderId: order2.id,
      name,
      qty,
      unitPriceMinor: price,
      unitCostMicros: taken2?.unitCostMicros ?? 0,
      cogsMinor: taken2?.cogsMinor ?? 0
    });
    return c.json({ board: await board(c.env.DB, staff, settings) }, 201);
  });
  app.post("/api/orders/:id/items/:itemId/void", async (c) => {
    if (!canManage(c.get("staff")))
      return fail(c, 403, "role", "Only an admin can void an item.");
    const settings = await getSettings(c.env.DB);
    if (!settings)
      return fail(c, 503, "settings", "Settings are missing.");
    const order2 = await loadOrder(c.env.DB, c.req.param("id"));
    if (!order2)
      return fail(c, 404, "order", "Order not found.");
    if (order2.status !== "open")
      return fail(c, 409, "order_closed", "This order is closed.");
    const itemId = c.req.param("itemId");
    const item = await c.env.DB.prepare(`SELECT id, status, name_snapshot, line_total_minor, product_id, qty,
              unit_cost_micros, stock_taken
         FROM order_items WHERE id = ? AND order_id = ?`).bind(itemId, order2.id).first();
    if (!item)
      return fail(c, 404, "item", "Item not found.");
    if (item.status === "void")
      return fail(c, 409, "void", "That item is already voided.");
    const body = await c.req.json().catch(() => null);
    const reason = typeof body?.reason === "string" && body.reason.trim() ? body.reason.trim().slice(0, 200) : null;
    const approval = await requireApproval(c, Number(item.line_total_minor ?? 0), body?.approvalSecret);
    if (!approval.ok)
      return approval.response;
    const now = nowIso();
    await c.env.DB.prepare(`UPDATE order_items SET status = 'void', voided_by = ?, voided_at = ?, void_reason = ?,
         approval_by = ?, updated_at = ? WHERE id = ?`).bind(c.get("staff").id, now, reason, approval.approvedBy, now, itemId).run();
    await returnStockForOrderItem(c.env.DB, item, "void", c.get("staff").id, reason, now);
    await refreshOrderCoupon(c.env.DB, order2.id, localDate(settings));
    await audit(c, "order.item_void", "order_items", itemId, { status: "active" }, {
      status: "void",
      reason,
      name: item.name_snapshot,
      amountMinor: item.line_total_minor,
      approvedBy: approval.approvedBy
    });
    return c.json({ board: await board(c.env.DB, c.get("staff"), settings) });
  });
  app.post("/api/orders/:id/coupon", async (c) => {
    const settings = await getSettings(c.env.DB);
    if (!settings)
      return fail(c, 503, "settings", "Settings are missing.");
    const order2 = await loadOrder(c.env.DB, c.req.param("id"));
    if (!order2)
      return fail(c, 404, "order", "Order not found.");
    if (order2.status !== "open")
      return fail(c, 409, "order_closed", "This order is closed.");
    const body = await c.req.json().catch(() => null);
    const code = typeof body?.code === "string" ? body.code.trim() : "";
    if (!code)
      return fail(c, 400, "coupon_code", "Enter the coupon code.");
    const existing = await activeCoupon(c.env.DB, order2.id);
    if (existing)
      return fail(c, 409, "coupon_applied", "This order already has a coupon; remove it first.");
    const coupon = await loadCouponByCode(c.env.DB, code);
    if (!coupon)
      return fail(c, 404, "coupon_invalid", "No coupon matches that code.");
    const evaluation = await evaluateOrderCoupon(c.env.DB, coupon, order2.id, localDate(settings));
    if (!evaluation.ok)
      return fail(c, 409, evaluation.error.code, evaluation.error.message);
    const redemptionId = crypto.randomUUID();
    const now = nowIso();
    await c.env.DB.batch([
      c.env.DB.prepare(`INSERT INTO coupon_redemptions
           (id, coupon_id, order_id, amount_minor, lines_json, redeemed_by, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`).bind(redemptionId, coupon.id, order2.id, evaluation.amountMinor, JSON.stringify(evaluation.lines), c.get("staff").id, now),
      c.env.DB.prepare("UPDATE coupons SET used_count = used_count + 1 WHERE id = ?").bind(coupon.id),
      c.env.DB.prepare("UPDATE orders SET order_discount_minor = ?, updated_at = ? WHERE id = ?").bind(evaluation.amountMinor, now, order2.id)
    ]);
    await recomputeOrder(c.env.DB, order2.id);
    await audit(c, "coupon.redeem", "orders", order2.id, null, {
      couponId: coupon.id,
      code: coupon.code,
      amountMinor: evaluation.amountMinor
    });
    return c.json({ board: await board(c.env.DB, c.get("staff"), settings) });
  });
  app.post("/api/orders/:id/coupon/remove", async (c) => {
    const settings = await getSettings(c.env.DB);
    if (!settings)
      return fail(c, 503, "settings", "Settings are missing.");
    const order2 = await loadOrder(c.env.DB, c.req.param("id"));
    if (!order2)
      return fail(c, 404, "order", "Order not found.");
    if (order2.status !== "open")
      return fail(c, 409, "order_closed", "This order is closed.");
    const applied = await activeCoupon(c.env.DB, order2.id);
    if (!applied)
      return fail(c, 404, "coupon", "This order has no coupon.");
    await releaseRedemption(c.env.DB, applied.redemption_id, applied.id);
    await c.env.DB.prepare("UPDATE orders SET order_discount_minor = 0, updated_at = ? WHERE id = ?").bind(nowIso(), order2.id).run();
    await recomputeOrder(c.env.DB, order2.id);
    await audit(c, "coupon.remove", "orders", order2.id, { code: applied.code }, null);
    return c.json({ board: await board(c.env.DB, c.get("staff"), settings) });
  });
  app.post("/api/orders/:id/settle", async (c) => {
    const staff = c.get("staff");
    const settings = await getSettings(c.env.DB);
    if (!settings)
      return fail(c, 503, "settings", "Settings are missing.");
    const order2 = await loadOrder(c.env.DB, c.req.param("id"));
    if (!order2)
      return fail(c, 404, "order", "Order not found.");
    if (order2.status !== "open")
      return fail(c, 409, "order_closed", "This order is already closed.");
    await refreshOrderCoupon(c.env.DB, order2.id, localDate(settings));
    const fresh = await loadOrder(c.env.DB, order2.id);
    if (!fresh)
      return fail(c, 404, "order", "Order not found.");
    const body = await c.req.json().catch(() => null);
    const rawTenders = Array.isArray(body?.payments) ? body.payments : null;
    const itemsResult = await c.env.DB.prepare(`SELECT seq, name_snapshot, qty, unit_price_minor, line_total_minor
         FROM order_items WHERE order_id = ? AND status = 'active' ORDER BY seq`).bind(order2.id).all();
    const items = (itemsResult.results ?? []).map((item) => ({
      seq: item.seq,
      name: item.name_snapshot,
      qty: item.qty,
      unitPriceMinor: item.unit_price_minor,
      lineTotalMinor: item.line_total_minor
    }));
    if (!items.length)
      return fail(c, 409, "order_empty", "Add at least one item before settling.");
    const loyalty = await applyReward(c.env.DB, settings, {
      code: body?.loyaltyCode,
      eligibleMinor: fresh.total_minor,
      useReward: body?.loyaltyReward !== false
    });
    if (!loyalty.ok)
      return fail(c, 400, loyalty.error.code, loyalty.error.message);
    const ticket = loyalty.ticket;
    const loyaltyDiscount = ticket?.discountMinor ?? 0;
    const totalMinor = Math.max(0, fresh.total_minor - loyaltyDiscount);
    const now = nowIso();
    let tenders = [];
    if (rawTenders) {
      if (rawTenders.length < 1 || rawTenders.length > 4)
        return fail(c, 400, "payments", "Use one to four payment rows.");
      for (const entry of rawTenders) {
        const amountMinor = Number(entry?.amountMinor);
        const method = entry?.method;
        if (!isPaymentMethod(method))
          return fail(c, 400, "method", "Pick a payment method.");
        if (!Number.isInteger(amountMinor) || amountMinor <= 0 || amountMinor > 1e8)
          return fail(c, 400, "amount", "Enter a valid amount for each payment row.");
        tenders.push({
          id: crypto.randomUUID(),
          amountMinor,
          method,
          reference: typeof entry?.reference === "string" ? entry.reference.trim().slice(0, 120) : null
        });
      }
      const sum = tenders.reduce((total, tender) => total + tender.amountMinor, 0);
      if (sum !== totalMinor)
        return fail(c, 400, "payments", "The payment rows must add up to the order total.");
    } else if (totalMinor > 0) {
      if (!isPaymentMethod(body?.method))
        return fail(c, 400, "method", "Pick a payment method.");
      tenders = [
        {
          id: crypto.randomUUID(),
          amountMinor: totalMinor,
          method: body.method,
          reference: typeof body?.reference === "string" ? body.reference.trim().slice(0, 120) : null
        }
      ];
    }
    const payments = tenders.map((tender) => ({
      id: tender.id,
      amountMinor: tender.amountMinor,
      direction: 1,
      kind: "settle",
      method: tender.method,
      reference: tender.reference,
      createdAt: now,
      takenBy: staff.full_name
    }));
    const seq = await nextReceiptNumber(c.env.DB, settings, new Date(now));
    const receiptId = crypto.randomUUID();
    const label = fresh.kind === "takeaway" ? "سفري" : fresh.table_name ? fresh.table_name : "كاشير";
    const payload = {
      title: fresh.kind === "takeaway" ? "فاتورة طلب سفري" : "فاتورة طلب كاشير",
      cafeName: settings.cafe_name,
      currency: settings.currency,
      symbol: settings.currency_symbol,
      decimals: settings.currency_decimals,
      number: seq.number,
      issuedAt: now,
      tableName: label,
      openedAt: fresh.created_at,
      closedAt: now,
      openedBy: fresh.created_by_name,
      closedBy: staff.full_name,
      devices: [],
      items,
      totals: {
        timeMinor: 0,
        itemsMinor: fresh.subtotal_minor,
        discountMinor: fresh.order_discount_minor,
        loyaltyDiscountMinor: loyaltyDiscount,
        taxMinor: fresh.tax_minor,
        totalMinor
      },
      loyalty: ticket ? {
        cardCode: ticket.cardCode,
        customerName: ticket.customerName,
        rewardUsed: ticket.rewardUsed,
        discountMinor: ticket.discountMinor,
        stamps: ticket.stamps,
        goal: ticket.goal,
        rewardsAfter: ticket.rewardsAfter
      } : null,
      payments,
      paidMinor: totalMinor,
      balanceMinor: 0,
      ewalletAddress: settings.ewallet_address,
      receiptFooter: settings.receipt_footer
    };
    const statements = [
      c.env.DB.prepare(`UPDATE orders SET status = 'settled', settled_at = ?, paid_minor = ?,
           total_minor = ?, updated_at = ? WHERE id = ?`).bind(now, totalMinor, totalMinor, now, order2.id),
      c.env.DB.prepare(`INSERT INTO receipts
           (id, kind, number, seq_date, seq_no, order_id, subtotal_minor,
            item_discount_minor, order_discount_minor, tax_minor, total_minor,
            paid_minor, refund_minor, currency, payload_json, issued_by, issued_at,
            loyalty_customer_id, loyalty_discount_minor, loyalty_reward_used)
         VALUES (?, 'order', ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?)`).bind(receiptId, seq.number, seq.seqDate, seq.seqNo, order2.id, fresh.subtotal_minor, fresh.order_discount_minor, fresh.tax_minor, totalMinor, totalMinor, settings.currency, JSON.stringify(payload), staff.id, now, ticket?.customerId ?? null, loyaltyDiscount, ticket?.rewardUsed ?? 0)
    ];
    if (ticket)
      statements.push(...loyaltyStatements(c.env.DB, ticket, receiptId, now, { orderId: order2.id }));
    for (const tender of tenders)
      statements.push(c.env.DB.prepare(`INSERT INTO payments
             (id, order_id, amount_minor, direction, kind, method, reference, taken_by, created_at)
           VALUES (?, ?, ?, 1, 'settle', ?, ?, ?, ?)`).bind(tender.id, order2.id, tender.amountMinor, tender.method, tender.reference, staff.id, now));
    try {
      await c.env.DB.batch(statements);
    } catch (error) {
      console.error("order settle failed", error);
      return fail(c, 409, "settle", "Could not settle the order. Please retry.");
    }
    await audit(c, "order.settle", "orders", order2.id, null, {
      totalMinor,
      payments: tenders.map((tender) => ({
        method: tender.method,
        amountMinor: tender.amountMinor
      })),
      receiptId,
      receiptNumber: seq.number,
      loyalty: ticket ? {
        cardCode: ticket.cardCode,
        rewardUsed: ticket.rewardUsed,
        discountMinor: ticket.discountMinor,
        stamps: ticket.stamps,
        rewardsAfter: ticket.rewardsAfter
      } : null
    });
    return c.json({
      receiptId,
      receiptNumber: seq.number,
      board: await board(c.env.DB, staff, settings)
    });
  });
  app.post("/api/orders/:id/void", async (c) => {
    if (!canManage(c.get("staff")))
      return fail(c, 403, "role", "Only an admin can void an order.");
    const settings = await getSettings(c.env.DB);
    if (!settings)
      return fail(c, 503, "settings", "Settings are missing.");
    const order2 = await loadOrder(c.env.DB, c.req.param("id"));
    if (!order2)
      return fail(c, 404, "order", "Order not found.");
    if (order2.status !== "open")
      return fail(c, 409, "order_closed", "This order is already closed.");
    const body = await c.req.json().catch(() => null);
    const reason = typeof body?.reason === "string" && body.reason.trim() ? body.reason.trim().slice(0, 200) : null;
    const approval = await requireApproval(c, Number(order2.total_minor ?? 0), body?.approvalSecret);
    if (!approval.ok)
      return approval.response;
    const applied = await activeCoupon(c.env.DB, order2.id);
    if (applied)
      await releaseRedemption(c.env.DB, applied.redemption_id, applied.id);
    const activeLines = await c.env.DB.prepare(`SELECT id, product_id, qty, unit_cost_micros, stock_taken
         FROM order_items WHERE order_id = ? AND status = 'active'`).bind(order2.id).all();
    const now = nowIso();
    await c.env.DB.batch([
      c.env.DB.prepare(`UPDATE orders SET status = 'void', voided_at = ?, void_reason = ?,
           order_discount_minor = 0, updated_at = ? WHERE id = ?`).bind(now, reason, now, order2.id),
      c.env.DB.prepare(`UPDATE order_items SET status = 'void', voided_at = ?, voided_by = ?,
           void_reason = COALESCE(void_reason, ?), approval_by = ?, updated_at = ?
         WHERE order_id = ? AND status = 'active'`).bind(now, c.get("staff").id, reason ?? "order void", approval.approvedBy, now, order2.id)
    ]);
    for (const line of activeLines.results ?? [])
      await returnStockForOrderItem(c.env.DB, line, "cancel", c.get("staff").id, reason, now);
    await audit(c, "order.void", "orders", order2.id, { status: "open" }, {
      status: "void",
      reason,
      totalMinor: order2.total_minor,
      approvedBy: approval.approvedBy
    });
    return c.json({ board: await board(c.env.DB, c.get("staff"), settings) });
  });
}

// src/worker/loyaltyDelete.ts
function loyaltyCardRestoreStatements(db, snapshot) {
  const statements = [];
  if (!snapshot?.card?.id)
    return statements;
  statements.push(insertRow(db, "loyalty_customers", snapshot.card));
  for (const entry of snapshot.ledger ?? [])
    statements.push(insertRow(db, "loyalty_ledger", entry));
  return statements;
}
function registerLoyaltyDelete(app) {
  app.delete("/api/loyalty/customers/:id", async (c) => {
    if (c.get("staff").role !== "superadmin")
      return fail(c, 403, "role", "Only the owner can delete a loyalty card.");
    const id = c.req.param("id");
    const card = await c.env.DB.prepare("SELECT * FROM loyalty_customers WHERE id = ?").bind(id).first();
    if (!card)
      return fail(c, 404, "loyalty_card", "Loyalty card not found.");
    const body = await c.req.json().catch(() => null);
    const reason = typeof body?.reason === "string" && body.reason.trim() ? body.reason.trim().slice(0, 200) : null;
    const ledger = await c.env.DB.prepare("SELECT * FROM loyalty_ledger WHERE customer_id = ? ORDER BY created_at").bind(id).all();
    const snapshot = {
      reason,
      card,
      ledger: ledger.results ?? []
    };
    try {
      await c.env.DB.batch([
        c.env.DB.prepare("UPDATE bookings SET loyalty_customer_id = NULL WHERE loyalty_customer_id = ?").bind(id),
        c.env.DB.prepare("UPDATE play_sessions SET loyalty_customer_id = NULL WHERE loyalty_customer_id = ?").bind(id),
        c.env.DB.prepare("UPDATE receipts SET loyalty_customer_id = NULL WHERE loyalty_customer_id = ?").bind(id),
        c.env.DB.prepare("UPDATE queue_entries SET loyalty_customer_id = NULL WHERE loyalty_customer_id = ?").bind(id),
        c.env.DB.prepare("DELETE FROM loyalty_ledger WHERE customer_id = ?").bind(id),
        c.env.DB.prepare("DELETE FROM loyalty_customers WHERE id = ?").bind(id)
      ]);
    } catch (error) {
      console.error("loyalty card delete failed", error);
      return fail(c, 409, "loyalty_card", "Could not delete the loyalty card. Please retry.");
    }
    await audit(c, "loyalty.card_delete", "loyalty_customers", id, snapshot, null);
    return c.json({ removed: true, name: card.name, cardCode: card.card_code });
  });
}

// src/worker/reports.ts
var DAY_MS2 = 86400000;
var num = (value) => Number(value ?? 0);
function resolveRange(settings, preset, from, to) {
  const today = localDate(settings);
  if (preset === "today")
    return { from: today, to: today };
  if (preset === "week")
    return { from: shiftDate(today, -6), to: today };
  if (preset === "month")
    return { from: `${today.slice(0, 7)}-01`, to: today };
  return { from, to };
}
var LOCAL_DATETIME = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})$/;
function wallInstant(settings, day, hour, minute) {
  const [year, month, date] = day.split("-").map(Number);
  const guess = Date.UTC(year, month - 1, date, hour, minute);
  const offsetAt = (at) => {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: settings.timezone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: false
    }).formatToParts(at);
    const get = (type) => Number(parts.find((part) => part.type === type)?.value ?? 0);
    return Date.UTC(get("year"), get("month") - 1, get("day"), get("hour") % 24, get("minute"), get("second")) - Math.floor(at.getTime() / 1000) * 1000;
  };
  const first = new Date(guess - offsetAt(new Date(guess)));
  return new Date(guess - offsetAt(first));
}
function registerReports(app) {
  app.get("/api/reports/sales", async (c) => {
    if (!canManage(c.get("staff")))
      return fail(c, 403, "role", "Only an admin can read reports.");
    const settings = await getSettings(c.env.DB);
    if (!settings)
      return fail(c, 503, "settings", "Settings are missing.");
    const preset = c.req.query("preset") ?? "week";
    const today = localDate(settings);
    const rawFrom = (c.req.query("from") ?? "").trim();
    const rawTo = (c.req.query("to") ?? "").trim() || today;
    let from;
    let to;
    let fromText;
    let toText;
    let start;
    let end;
    if (preset === "custom") {
      const parse = (raw2) => {
        if (isDate(raw2))
          return { day: raw2, clock: "", exact: null };
        const match2 = LOCAL_DATETIME.exec(raw2);
        if (!match2)
          return null;
        const [, day, hh, mm] = match2;
        const hour = Number(hh);
        const minute = Number(mm);
        if (hour > 23 || minute > 59)
          return null;
        return { day, clock: ` ${hh}:${mm}`, exact: wallInstant(settings, day, hour, minute) };
      };
      const edgeFrom = parse(rawFrom);
      const edgeTo = parse(rawTo);
      if (!edgeFrom || !edgeTo)
        return fail(c, 400, "range", "Use YYYY-MM-DD or YYYY-MM-DDTHH:MM for a custom range.");
      from = edgeFrom.day;
      to = edgeTo.day;
      fromText = `${edgeFrom.day}${edgeFrom.clock}`;
      toText = `${edgeTo.day}${edgeTo.clock}`;
      start = edgeFrom.exact ?? dayStart(settings, from);
      end = edgeTo.exact ? new Date(edgeTo.exact.getTime() + 1) : new Date(dayStart(settings, to).getTime() + DAY_MS2);
      if (end.getTime() <= start.getTime())
        return fail(c, 400, "range", "The end must be after the start.");
    } else {
      const range = resolveRange(settings, preset, rawFrom, rawTo);
      from = range.from;
      to = range.to;
      fromText = from;
      toText = to;
      if (!isDate(from) || !isDate(to))
        return fail(c, 400, "range", "Use YYYY-MM-DD dates.");
      if (to < from)
        return fail(c, 400, "range", "The end date must be on or after the start date.");
      start = dayStart(settings, from);
      end = new Date(dayStart(settings, to).getTime() + DAY_MS2);
    }
    const days = Math.round((dayStart(settings, to).getTime() - dayStart(settings, from).getTime()) / DAY_MS2) + 1;
    if (days > 366)
      return fail(c, 400, "range", "Choose a range of a year or less.");
    const startIso = start.toISOString();
    const endIso = end.toISOString();
    const generatedAt = new Date().toISOString();
    const [
      sessions,
      orders,
      receipts,
      tenders,
      refunds,
      items,
      categories,
      daily,
      bookings,
      staff,
      cashiers,
      coupons,
      loyalty,
      topCards,
      deviceUsage,
      tableUsage
    ] = await Promise.all([
      c.env.DB.prepare(`SELECT COUNT(*) AS count,
                COALESCE(SUM(billed_minutes), 0) AS minutes,
                COALESCE(SUM(time_amount_minor), 0) AS play,
                COALESCE(SUM(items_amount_minor), 0) AS items,
                COALESCE(SUM(discount_minor), 0) AS discounts
           FROM play_sessions
          WHERE status = 'closed' AND ended_at >= ? AND ended_at < ?`).bind(startIso, endIso).first(),
      c.env.DB.prepare(`SELECT COUNT(*) AS count,
                COALESCE(SUM(subtotal_minor), 0) AS items,
                COALESCE(SUM(order_discount_minor), 0) AS discounts
           FROM orders
          WHERE kind IN ('counter','takeaway') AND status = 'settled'
            AND settled_at >= ? AND settled_at < ?`).bind(startIso, endIso).first(),
      c.env.DB.prepare(`SELECT kind, COUNT(*) AS count, COALESCE(SUM(total_minor), 0) AS total
           FROM receipts
          WHERE voided_at IS NULL AND kind IN ('session','order')
            AND issued_at >= ? AND issued_at < ?
          GROUP BY kind`).bind(startIso, endIso).all(),
      c.env.DB.prepare(`SELECT method, COUNT(*) AS count,
                COALESCE(SUM(CASE WHEN direction = 1 THEN amount_minor
                                  ELSE -amount_minor END), 0) AS net
           FROM payments
          WHERE voided_at IS NULL AND created_at >= ? AND created_at < ?
          GROUP BY method
          ORDER BY net DESC`).bind(startIso, endIso).all(),
      c.env.DB.prepare(`SELECT COALESCE(SUM(amount_minor), 0) AS total
           FROM payments
          WHERE kind = 'refund' AND voided_at IS NULL
            AND created_at >= ? AND created_at < ?`).bind(startIso, endIso).first(),
      c.env.DB.prepare(`SELECT oi.name_snapshot AS name, oi.category_snapshot AS category,
                SUM(oi.qty) AS qty, SUM(oi.line_total_minor) AS amount
           FROM order_items oi
           JOIN orders o ON o.id = oi.order_id
          WHERE oi.status = 'active' AND o.status = 'settled'
            AND o.settled_at >= ? AND o.settled_at < ?
          GROUP BY oi.name_snapshot, oi.category_snapshot
          ORDER BY amount DESC, qty DESC
          LIMIT 12`).bind(startIso, endIso).all(),
      c.env.DB.prepare(`SELECT COALESCE(NULLIF(oi.category_snapshot, ''), 'أخرى') AS name,
                SUM(oi.qty) AS qty, SUM(oi.line_total_minor) AS amount
           FROM order_items oi
           JOIN orders o ON o.id = oi.order_id
          WHERE oi.status = 'active' AND o.status = 'settled'
            AND o.settled_at >= ? AND o.settled_at < ?
          GROUP BY COALESCE(NULLIF(oi.category_snapshot, ''), 'أخرى')
          ORDER BY amount DESC`).bind(startIso, endIso).all(),
      c.env.DB.prepare(`SELECT seq_date AS date, COUNT(*) AS receipts, COALESCE(SUM(total_minor), 0) AS total
           FROM receipts
          WHERE voided_at IS NULL AND kind IN ('session','order')
            AND issued_at >= ? AND issued_at < ?
          GROUP BY seq_date
          ORDER BY seq_date`).bind(startIso, endIso).all(),
      c.env.DB.prepare(`SELECT status, COUNT(*) AS count FROM bookings
          WHERE starts_at >= ? AND starts_at < ?
          GROUP BY status`).bind(startIso, endIso).all(),
      c.env.DB.prepare(`SELECT s.full_name AS name, COUNT(*) AS receipts,
                COALESCE(SUM(r.total_minor), 0) AS amount
           FROM receipts r
           JOIN staff s ON s.id = r.issued_by
          WHERE r.voided_at IS NULL AND r.kind IN ('session','order')
            AND r.issued_at >= ? AND r.issued_at < ?
          GROUP BY r.issued_by, s.full_name
          ORDER BY amount DESC`).bind(startIso, endIso).all(),
      c.env.DB.prepare(`SELECT s.full_name AS name, COUNT(*) AS payments,
                COALESCE(SUM(CASE WHEN p.direction = 1 THEN p.amount_minor ELSE 0 END), 0) AS collected,
                COALESCE(SUM(CASE WHEN p.direction = -1 THEN p.amount_minor ELSE 0 END), 0) AS refunded,
                COALESCE(SUM(CASE WHEN p.method = 'cash' THEN p.direction * p.amount_minor ELSE 0 END), 0) AS cash_net
           FROM payments p
           JOIN staff s ON s.id = p.taken_by
          WHERE p.voided_at IS NULL AND p.created_at >= ? AND p.created_at < ?
          GROUP BY p.taken_by, s.full_name
          ORDER BY collected DESC`).bind(startIso, endIso).all(),
      c.env.DB.prepare(`SELECT COUNT(*) AS count, COALESCE(SUM(amount_minor), 0) AS amount
           FROM coupon_redemptions
          WHERE voided_at IS NULL AND created_at >= ? AND created_at < ?`).bind(startIso, endIso).first(),
      c.env.DB.prepare(`SELECT
           (SELECT COUNT(*) FROM loyalty_customers) AS cards,
           (SELECT COUNT(*) FROM loyalty_customers
             WHERE created_at >= ? AND created_at < ?) AS new_cards,
           (SELECT COALESCE(SUM(stamps), 0) FROM loyalty_customers) AS stamps_current,
           (SELECT COALESCE(SUM(rewards), 0) FROM loyalty_customers) AS rewards_outstanding,
           (SELECT COUNT(*) FROM loyalty_ledger
             WHERE kind = 'stamp' AND created_at >= ? AND created_at < ?) AS stamps_issued,
           (SELECT COUNT(*) FROM loyalty_ledger
             WHERE kind = 'reward' AND created_at >= ? AND created_at < ?) AS rewards_earned,
           (SELECT COUNT(*) FROM loyalty_ledger
             WHERE kind = 'redeem' AND created_at >= ? AND created_at < ?) AS rewards_redeemed,
           (SELECT COALESCE(SUM(loyalty_discount_minor), 0) FROM receipts
             WHERE voided_at IS NULL AND issued_at >= ? AND issued_at < ?) AS discount`).bind(startIso, endIso, startIso, endIso, startIso, endIso, startIso, endIso, startIso, endIso).first(),
      c.env.DB.prepare(`SELECT name, card_code, stamps, rewards, lifetime_stamps
           FROM loyalty_customers
          ORDER BY lifetime_stamps DESC, created_at
          LIMIT 5`).all(),
      c.env.DB.prepare(`SELECT d.label, dt.code AS type_code,
                COUNT(DISTINCT sd.session_id) AS sessions,
                COALESCE(SUM(sd.minutes_billed), 0) AS minutes,
                COALESCE(SUM(sd.amount_minor), 0) AS amount
           FROM session_devices sd
           JOIN play_sessions ps ON ps.id = sd.session_id
           JOIN devices d ON d.id = sd.device_id
           JOIN device_types dt ON dt.id = d.device_type_id
          WHERE ps.status = 'closed' AND ps.ended_at >= ? AND ps.ended_at < ?
          GROUP BY sd.device_id, d.label, dt.code
          ORDER BY minutes DESC, amount DESC`).bind(startIso, endIso).all(),
      c.env.DB.prepare(`SELECT COALESCE(ct.name, 'بدون طاولة') AS name, COUNT(*) AS sessions,
                COALESCE(SUM(ps.billed_minutes), 0) AS minutes,
                COALESCE(SUM(ps.time_amount_minor), 0) AS amount
           FROM play_sessions ps
           LEFT JOIN cafe_tables ct ON ct.id = ps.table_id
          WHERE ps.status = 'closed' AND ps.ended_at >= ? AND ps.ended_at < ?
          GROUP BY ps.table_id, ct.name
          ORDER BY minutes DESC, amount DESC`).bind(startIso, endIso).all()
    ]);
    const receiptsByKind = new Map((receipts.results ?? []).map((row) => [row.kind, { count: num(row.count), total: num(row.total) }]));
    const sessionRevenueMinor = receiptsByKind.get("session")?.total ?? 0;
    const orderRevenueMinor = receiptsByKind.get("order")?.total ?? 0;
    const sessionsCount = num(sessions?.count);
    const ordersCount = num(orders?.count);
    const byDate = new Map((daily.results ?? []).map((row) => [row.date, { total: num(row.total), count: num(row.receipts) }]));
    const series = [];
    for (let index = 0;index < days; index += 1) {
      const date = shiftDate(from, index);
      const row = byDate.get(date);
      series.push({ date, revenueMinor: row?.total ?? 0, receipts: row?.count ?? 0 });
    }
    const bookingCounts = new Map((bookings.results ?? []).map((row) => [row.status, num(row.count)]));
    return c.json({
      cafeName: settings.cafe_name,
      range: { from, to, fromText, toText, days, preset },
      today,
      timezone: settings.timezone,
      generatedAt,
      currency: {
        symbol: settings.currency_symbol,
        decimals: settings.currency_decimals
      },
      totals: {
        revenueMinor: sessionRevenueMinor + orderRevenueMinor,
        sessionRevenueMinor,
        orderRevenueMinor,
        playMinor: num(sessions?.play),
        itemsMinor: num(sessions?.items) + num(orders?.items),
        discountsMinor: num(sessions?.discounts) + num(orders?.discounts),
        refundsMinor: num(refunds?.total),
        sessionsCount,
        ordersCount,
        receiptsCount: (receiptsByKind.get("session")?.count ?? 0) + (receiptsByKind.get("order")?.count ?? 0),
        billedMinutes: num(sessions?.minutes),
        avgSessionMinor: sessionsCount > 0 ? Math.round(sessionRevenueMinor / sessionsCount) : 0
      },
      tenders: (tenders.results ?? []).map((row) => ({
        method: row.method,
        amountMinor: num(row.net),
        count: num(row.count)
      })),
      categories: (categories.results ?? []).map((row) => ({
        name: row.name,
        qty: num(row.qty),
        amountMinor: num(row.amount)
      })),
      items: (items.results ?? []).map((row) => ({
        name: row.name,
        category: row.category,
        qty: num(row.qty),
        amountMinor: num(row.amount)
      })),
      daily: series,
      staff: (staff.results ?? []).map((row) => ({
        name: row.name,
        receipts: num(row.receipts),
        amountMinor: num(row.amount)
      })),
      cashiers: (cashiers.results ?? []).map((row) => ({
        name: row.name,
        payments: num(row.payments),
        collectedMinor: num(row.collected),
        refundedMinor: num(row.refunded),
        netMinor: num(row.collected) - num(row.refunded),
        cashNetMinor: num(row.cash_net)
      })),
      bookings: {
        total: [...bookingCounts.values()].reduce((sum, value) => sum + value, 0),
        completed: bookingCounts.get("completed") ?? 0,
        cancelled: bookingCounts.get("cancelled") ?? 0,
        noShow: bookingCounts.get("no_show") ?? 0,
        live: (bookingCounts.get("pending") ?? 0) + (bookingCounts.get("confirmed") ?? 0) + (bookingCounts.get("seated") ?? 0)
      },
      coupons: { count: num(coupons?.count), amountMinor: num(coupons?.amount) },
      loyalty: {
        cards: num(loyalty?.cards),
        newCards: num(loyalty?.new_cards),
        stampsCurrent: num(loyalty?.stamps_current),
        rewardsOutstanding: num(loyalty?.rewards_outstanding),
        stampsIssued: num(loyalty?.stamps_issued),
        rewardsEarned: num(loyalty?.rewards_earned),
        rewardsRedeemed: num(loyalty?.rewards_redeemed),
        discountMinor: num(loyalty?.discount),
        topCards: (topCards.results ?? []).map((row) => ({
          name: row.name,
          cardCode: row.card_code,
          stamps: num(row.stamps),
          rewards: num(row.rewards),
          lifetimeStamps: num(row.lifetime_stamps)
        }))
      },
      usage: {
        devices: (deviceUsage.results ?? []).map((row) => ({
          label: row.label,
          typeCode: row.type_code,
          sessions: num(row.sessions),
          minutes: num(row.minutes),
          amountMinor: num(row.amount)
        })),
        tables: (tableUsage.results ?? []).map((row) => ({
          name: row.name,
          sessions: num(row.sessions),
          minutes: num(row.minutes),
          amountMinor: num(row.amount)
        }))
      }
    });
  });
}

// src/worker/deviceLog.ts
function registerDeviceLog(app) {
  app.get("/api/admin/login-log", async (c) => {
    if (c.get("staff").role !== "superadmin")
      return fail(c, 403, "role", "Only the owner can read the sign-in log.");
    const now = nowIso();
    const rows2 = await c.env.DB.prepare(`SELECT ss.id, ss.staff_id, ss.device_id, ss.ip, ss.user_agent, ss.created_at,
              ss.last_seen_at, ss.expires_at, ss.revoked_at,
              s.full_name, s.role,
              (SELECT COUNT(*) FROM staff_sessions prev
                WHERE prev.staff_id = ss.staff_id AND prev.device_id IS NOT NULL
                  AND prev.device_id = ss.device_id AND prev.created_at < ss.created_at)
                AS seen_before
         FROM staff_sessions ss
         JOIN staff s ON s.id = ss.staff_id
        ORDER BY ss.created_at DESC
        LIMIT 200`).all();
    return c.json({
      entries: (rows2.results ?? []).map((row) => ({
        id: row.id,
        staffId: row.staff_id,
        staffName: row.full_name,
        role: row.role,
        deviceId: row.device_id,
        newDevice: Boolean(row.device_id) && Number(row.seen_before ?? 0) === 0,
        ip: row.ip,
        userAgent: row.user_agent,
        createdAt: row.created_at,
        lastSeenAt: row.last_seen_at,
        active: !row.revoked_at && row.expires_at > now
      }))
    });
  });
  app.post("/api/admin/login-log/:id/revoke", async (c) => {
    if (c.get("staff").role !== "superadmin")
      return fail(c, 403, "role", "Only the owner can end a sign-in.");
    const id = c.req.param("id");
    const row = await c.env.DB.prepare("SELECT id, staff_id, device_id, revoked_at FROM staff_sessions WHERE id = ?").bind(id).first();
    if (!row)
      return fail(c, 404, "session", "That sign-in was not found.");
    if (row.revoked_at)
      return c.json({ ok: true });
    const now = nowIso();
    await c.env.DB.prepare("UPDATE staff_sessions SET revoked_at = ? WHERE id = ?").bind(now, id).run();
    await audit(c, "session.revoke", "staff_sessions", id, null, {
      staffId: row.staff_id,
      deviceId: row.device_id
    });
    return c.json({ ok: true });
  });
}

// src/worker/auditLog.ts
var DAY_MS3 = 86400000;
var UNDO_WINDOW_MS = 7 * DAY_MS3;
var RETENTION_DAYS = 30;
var UNDOABLE = new Set([
  "booking.delete",
  "receipt.delete",
  "staff.delete",
  "product.delete",
  "coupon.delete",
  "device.remove",
  "table.remove",
  "loyalty.card_delete"
]);
function parsed(raw2) {
  if (!raw2)
    return null;
  try {
    return JSON.parse(raw2);
  } catch {
    return null;
  }
}
function withinWindow(createdAt, undoneAt) {
  return !undoneAt && Date.now() - Date.parse(createdAt) <= UNDO_WINDOW_MS;
}
var LOOKUP_CHUNK = 80;
function chunk(items, size = LOOKUP_CHUNK) {
  const groups = [];
  for (let i = 0;i < items.length; i += size)
    groups.push(items.slice(i, i + size));
  return groups;
}
var DEVICE_KEY = /^device_?ids?$/i;
function collectDeviceRefs(value, refs, depth = 0) {
  if (!value || typeof value !== "object" || depth > 6)
    return;
  if (Array.isArray(value)) {
    for (const item of value)
      collectDeviceRefs(item, refs, depth + 1);
    return;
  }
  for (const [key, item] of Object.entries(value)) {
    if (DEVICE_KEY.test(key)) {
      const ids = Array.isArray(item) ? item : [item];
      for (const id of ids)
        if (typeof id === "string" && id)
          refs.ids.add(id);
      continue;
    }
    if (key === "device" && item && typeof item === "object" && !Array.isArray(item)) {
      const snapshot = item;
      if (typeof snapshot.id === "string" && snapshot.id) {
        refs.ids.add(snapshot.id);
        if (typeof snapshot.label === "string" && snapshot.label)
          refs.labels.set(snapshot.id, snapshot.label);
      }
      continue;
    }
    collectDeviceRefs(item, refs, depth + 1);
  }
}
var SESSION_KEY = /^session_?id$/i;
function collectSessionRefs(value, ids, depth = 0) {
  if (!value || typeof value !== "object" || depth > 6)
    return;
  if (Array.isArray(value)) {
    for (const item of value)
      collectSessionRefs(item, ids, depth + 1);
    return;
  }
  for (const [key, item] of Object.entries(value)) {
    if (SESSION_KEY.test(key)) {
      if (typeof item === "string" && item)
        ids.add(item);
      continue;
    }
    collectSessionRefs(item, ids, depth + 1);
  }
}
async function linkedSessionIds(db, sql, ids) {
  const links = [];
  for (const part of chunk([...new Set(ids)])) {
    const marks2 = part.map(() => "?").join(",");
    const found = await db.prepare(sql.replace("$MARKS", marks2)).bind(...part).all();
    for (const item of found.results ?? [])
      if (item.session_id)
        links.push({ ownerId: item.owner_id, sessionId: item.session_id });
  }
  return links;
}
async function linkedDeviceIds(db, sql, ids) {
  const links = [];
  const unique2 = [...new Set(ids)];
  for (const part of chunk(unique2)) {
    const marks2 = part.map(() => "?").join(",");
    const found = await db.prepare(sql.replace("$MARKS", marks2)).bind(...part).all();
    for (const item of found.results ?? [])
      if (item.device_id)
        links.push({ ownerId: item.owner_id, deviceId: item.device_id });
  }
  return links;
}
function registerAuditLog(app) {
  app.get("/api/admin/audit", async (c) => {
    if (!canManage(c.get("staff")))
      return fail(c, 403, "role", "Only an admin can read the audit trail.");
    const isOwner2 = c.get("staff").role === "superadmin";
    const settings = await getSettings(c.env.DB);
    if (!settings)
      return fail(c, 503, "settings", "Settings are missing.");
    const rawDays = Number(c.req.query("days") ?? 1);
    const days = Number.isInteger(rawDays) ? Math.min(RETENTION_DAYS, Math.max(1, rawDays)) : 1;
    const action = (c.req.query("action") ?? "").trim().slice(0, 80);
    const q = (c.req.query("q") ?? "").trim().slice(0, 80);
    const today = localDate(settings);
    const keepFrom = shiftDate(today, -RETENTION_DAYS);
    await c.env.DB.prepare("DELETE FROM audit_log WHERE created_at < ?").bind(dayStart(settings, keepFrom).toISOString()).run();
    const from = shiftDate(today, -(days - 1));
    const startIso = dayStart(settings, from).toISOString();
    const endIso = new Date(dayStart(settings, today).getTime() + DAY_MS3).toISOString();
    const where = ["a.created_at >= ?", "a.created_at < ?"];
    const binds = [startIso, endIso];
    if (action) {
      where.push("a.action LIKE ?");
      binds.push(`%${action}%`);
    }
    if (q) {
      where.push("(a.entity_id LIKE ? OR a.action LIKE ? OR s.full_name LIKE ?)");
      binds.push(`%${q}%`, `%${q}%`, `%${q}%`);
    }
    const rows2 = await c.env.DB.prepare(`SELECT a.id, a.action, a.entity_type, a.entity_id, a.before_json,
              a.after_json, a.actor_role, a.created_at, a.undone_at,
              s.full_name AS actor_name
         FROM audit_log a
         LEFT JOIN staff s ON s.id = a.actor_id
        WHERE ${where.join(" AND ")}
        ORDER BY a.created_at DESC
        LIMIT 300`).bind(...binds).all();
    const raw2 = (rows2.results ?? []).map((row) => ({
      row,
      before: parsed(row.before_json),
      after: parsed(row.after_json)
    }));
    const refsByEntry = new Map;
    const refsOf = (id) => {
      let refs = refsByEntry.get(id);
      if (!refs) {
        refs = { ids: new Set, labels: new Map };
        refsByEntry.set(id, refs);
      }
      return refs;
    };
    for (const entry of raw2) {
      const refs = refsOf(entry.row.id);
      collectDeviceRefs(entry.before, refs);
      collectDeviceRefs(entry.after, refs);
      if (entry.row.entity_type === "devices" && entry.row.entity_id) {
        refs.ids.add(entry.row.entity_id);
        for (const snap of [entry.before, entry.after]) {
          const data = snap;
          if (data && typeof data.label === "string" && data.label)
            refs.labels.set(entry.row.entity_id, data.label);
          const device = data?.device;
          if (device && typeof device.label === "string" && device.label)
            refs.labels.set(entry.row.entity_id, device.label);
        }
      }
    }
    const entityIds = (type) => raw2.filter((entry) => entry.row.entity_type === type).map((entry) => entry.row.entity_id);
    const links = [
      ...await linkedDeviceIds(c.env.DB, "SELECT session_id AS owner_id, device_id FROM session_devices WHERE session_id IN ($MARKS)", entityIds("play_sessions")),
      ...await linkedDeviceIds(c.env.DB, "SELECT id AS owner_id, device_id FROM session_devices WHERE id IN ($MARKS)", entityIds("session_devices")),
      ...await linkedDeviceIds(c.env.DB, "SELECT booking_id AS owner_id, device_id FROM booking_devices WHERE booking_id IN ($MARKS)", entityIds("bookings")),
      ...await linkedDeviceIds(c.env.DB, "SELECT id AS owner_id, device_id FROM queue_entries WHERE device_id IS NOT NULL AND id IN ($MARKS)", entityIds("queue_entries"))
    ];
    const entryOfLink = new Map;
    for (const entry of raw2) {
      const ids = entryOfLink.get(entry.row.entity_id);
      if (ids)
        ids.push(entry.row.id);
      else
        entryOfLink.set(entry.row.entity_id, [entry.row.id]);
    }
    for (const link of links) {
      for (const entryId of entryOfLink.get(link.ownerId) ?? [])
        refsOf(entryId).ids.add(link.deviceId);
    }
    const allDeviceIds = new Set;
    for (const refs of refsByEntry.values())
      for (const id of refs.ids)
        allDeviceIds.add(id);
    const labelById = new Map;
    for (const part of chunk([...allDeviceIds])) {
      const marks2 = part.map(() => "?").join(",");
      const found = await c.env.DB.prepare(`SELECT id, label FROM devices WHERE id IN (${marks2})`).bind(...part).all();
      for (const device of found.results ?? [])
        labelById.set(device.id, device.label);
    }
    const sessionsByEntry = new Map;
    const sessionsOf = (id) => {
      let set = sessionsByEntry.get(id);
      if (!set) {
        set = new Set;
        sessionsByEntry.set(id, set);
      }
      return set;
    };
    for (const entry of raw2) {
      const set = sessionsOf(entry.row.id);
      if (entry.row.entity_type === "play_sessions" && entry.row.entity_id)
        set.add(entry.row.entity_id);
      collectSessionRefs(entry.before, set);
      collectSessionRefs(entry.after, set);
    }
    const sessionLinks = [
      ...await linkedSessionIds(c.env.DB, "SELECT id AS owner_id, session_id FROM session_devices WHERE session_id IS NOT NULL AND id IN ($MARKS)", entityIds("session_devices")),
      ...await linkedSessionIds(c.env.DB, "SELECT id AS owner_id, session_id FROM orders WHERE session_id IS NOT NULL AND id IN ($MARKS)", entityIds("orders")),
      ...await linkedSessionIds(c.env.DB, "SELECT oi.id AS owner_id, o.session_id AS session_id FROM order_items oi JOIN orders o ON o.id = oi.order_id WHERE o.session_id IS NOT NULL AND oi.id IN ($MARKS)", entityIds("order_items")),
      ...await linkedSessionIds(c.env.DB, "SELECT id AS owner_id, session_id FROM payments WHERE session_id IS NOT NULL AND id IN ($MARKS)", entityIds("payments")),
      ...await linkedSessionIds(c.env.DB, "SELECT id AS owner_id, session_id FROM receipts WHERE session_id IS NOT NULL AND id IN ($MARKS)", entityIds("receipts")),
      ...await linkedSessionIds(c.env.DB, "SELECT id AS owner_id, session_id FROM coupon_redemptions WHERE session_id IS NOT NULL AND id IN ($MARKS)", entityIds("coupon_redemptions"))
    ];
    for (const link of sessionLinks) {
      for (const entryId of entryOfLink.get(link.ownerId) ?? [])
        sessionsOf(entryId).add(link.sessionId);
    }
    const isoText = (value) => typeof value === "string" && value ? value : null;
    const bookingTimesFrom = (value) => {
      if (!value || typeof value !== "object" || Array.isArray(value))
        return null;
      const data = value;
      const nested = data.booking && typeof data.booking === "object" && !Array.isArray(data.booking) ? data.booking : null;
      const startsAt = isoText(data.startIso) ?? isoText(data.startsAt) ?? isoText(data.starts_at) ?? isoText(nested?.starts_at) ?? isoText(nested?.startsAt);
      const endsAt = isoText(data.endIso) ?? isoText(data.endsAt) ?? isoText(data.ends_at) ?? isoText(nested?.ends_at) ?? isoText(nested?.endsAt);
      return startsAt && endsAt ? { startsAt, endsAt } : null;
    };
    const bookingTimesByEntry = new Map;
    const missingBookingIds = new Set;
    for (const entry of raw2) {
      if (entry.row.entity_type !== "bookings")
        continue;
      const times = bookingTimesFrom(entry.after) ?? bookingTimesFrom(entry.before);
      if (times)
        bookingTimesByEntry.set(entry.row.id, times);
      else if (entry.row.entity_id)
        missingBookingIds.add(entry.row.entity_id);
    }
    const bookingTimesById = new Map;
    for (const part of chunk([...missingBookingIds])) {
      const marks2 = part.map(() => "?").join(",");
      const found = await c.env.DB.prepare(`SELECT id, starts_at, ends_at FROM bookings WHERE id IN (${marks2})`).bind(...part).all();
      for (const booking of found.results ?? [])
        bookingTimesById.set(booking.id, {
          startsAt: booking.starts_at,
          endsAt: booking.ends_at
        });
    }
    const allSessionIds = new Set;
    for (const set of sessionsByEntry.values())
      for (const id of set)
        allSessionIds.add(id);
    const sessionById = new Map;
    for (const part of chunk([...allSessionIds])) {
      const marks2 = part.map(() => "?").join(",");
      const found = await c.env.DB.prepare(`SELECT id, started_at, ended_at, billed_minutes FROM play_sessions WHERE id IN (${marks2})`).bind(...part).all();
      for (const session of found.results ?? [])
        sessionById.set(session.id, session);
    }
    const nowMs = Date.now();
    return c.json({
      days,
      from,
      to: today,
      timezone: settings.timezone,
      currency: { symbol: settings.currency_symbol, decimals: settings.currency_decimals },
      entries: raw2.map(({ row, before, after }) => {
        const restorable = (() => {
          if (row.action === "booking.delete")
            return Boolean(before?.booking?.id);
          if (row.action === "receipt.delete")
            return Boolean(before?.receipts?.length);
          if (row.action === "staff.delete")
            return Boolean(before?.id);
          if (row.action === "loyalty.card_delete")
            return Boolean(before?.card?.id);
          return true;
        })();
        const refs = refsByEntry.get(row.id);
        const devices = [];
        for (const id of refs?.ids ?? []) {
          const label = labelById.get(id) ?? refs?.labels.get(id);
          if (label && !devices.includes(label))
            devices.push(label);
        }
        const sessionInfo = (() => {
          for (const id of sessionsOf(row.id)) {
            const found = sessionById.get(id);
            if (!found)
              continue;
            const start = Date.parse(found.started_at);
            if (Number.isNaN(start))
              continue;
            const live = !found.ended_at;
            const end = found.ended_at ? Date.parse(found.ended_at) : NaN;
            const minutes = live ? Math.max(0, Math.round((nowMs - start) / 60000)) : found.billed_minutes ?? (Number.isNaN(end) ? 0 : Math.max(0, Math.round((end - start) / 60000)));
            return {
              startedAt: found.started_at,
              endedAt: found.ended_at,
              minutes,
              billedMinutes: found.billed_minutes,
              live
            };
          }
          const data = after;
          if (row.action === "session.close" && typeof data?.minutes === "number")
            return {
              startedAt: null,
              endedAt: null,
              minutes: data.minutes,
              billedMinutes: data.minutes,
              live: false
            };
          return null;
        })();
        return {
          id: row.id,
          actorName: row.actor_name,
          actorRole: row.actor_role,
          action: row.action,
          entityType: row.entity_type,
          entityId: row.entity_id,
          devices,
          bookingInfo: row.entity_type === "bookings" ? bookingTimesByEntry.get(row.id) ?? bookingTimesById.get(row.entity_id) ?? null : null,
          sessionInfo,
          before: isOwner2 ? before : null,
          after: isOwner2 ? after : null,
          createdAt: row.created_at,
          undoable: isOwner2 && UNDOABLE.has(row.action) && withinWindow(row.created_at, row.undone_at) && restorable,
          undoneAt: row.undone_at
        };
      })
    });
  });
  app.post("/api/admin/audit/:id/undo", async (c) => {
    const staff = c.get("staff");
    if (staff.role !== "superadmin")
      return fail(c, 403, "role", "Only the owner can undo an action.");
    const row = await c.env.DB.prepare(`SELECT id, action, entity_type, entity_id, before_json, created_at, undone_at
         FROM audit_log WHERE id = ?`).bind(c.req.param("id")).first();
    if (!row)
      return fail(c, 404, "audit", "That audit entry was not found.");
    if (!UNDOABLE.has(row.action))
      return fail(c, 409, "undo_kind", "This action cannot be undone.");
    if (row.undone_at)
      return fail(c, 409, "undo_done", "This action was already undone.");
    if (Date.now() - Date.parse(row.created_at) > UNDO_WINDOW_MS)
      return fail(c, 409, "undo_expired", "Undo is only available for seven days.");
    const before = parsed(row.before_json);
    const now = new Date().toISOString();
    const statements = [];
    let receiptSnapshot = null;
    if (row.action === "booking.delete") {
      const snapshot = before;
      if (!snapshot?.booking?.id)
        return fail(c, 409, "undo_data", "This entry has no booking to restore.");
      const clash = await c.env.DB.prepare("SELECT 1 AS n FROM bookings WHERE id = ? OR code = ?").bind(row.entity_id, snapshot.booking.code).first();
      if (clash)
        return fail(c, 409, "undo_conflict", "That booking code is now used by another booking.");
      statements.push(...bookingRestoreStatements(c.env.DB, snapshot));
    } else if (row.action === "receipt.delete") {
      const snapshot = before;
      if (!snapshot?.receipts?.length)
        return fail(c, 409, "undo_data", "This entry has no receipt to restore.");
      for (const receipt of snapshot.receipts) {
        const clash = await c.env.DB.prepare(`SELECT 1 AS n FROM receipts
            WHERE id = ? OR number = ? OR (seq_date = ? AND seq_no = ?)`).bind(receipt.id, receipt.number, receipt.seq_date, receipt.seq_no).first();
        if (clash)
          return fail(c, 409, "undo_conflict", "That receipt number has been reused by a newer receipt.");
      }
      if (snapshot.booking) {
        const clash = await c.env.DB.prepare("SELECT 1 AS n FROM bookings WHERE id = ? OR code = ?").bind(snapshot.booking.id, snapshot.booking.code).first();
        if (clash)
          return fail(c, 409, "undo_conflict", "That booking code is now used by another booking.");
      }
      statements.push(...receiptRestoreStatements(c.env.DB, snapshot));
      receiptSnapshot = snapshot;
    } else if (row.action === "loyalty.card_delete") {
      const snapshot = before;
      if (!snapshot?.card?.id)
        return fail(c, 409, "undo_data", "This entry has no card to restore.");
      const clash = await c.env.DB.prepare("SELECT 1 AS n FROM loyalty_customers WHERE id = ? OR card_code = ?").bind(snapshot.card.id, snapshot.card.card_code).first();
      if (clash)
        return fail(c, 409, "undo_conflict", "That card code is now used by another card.");
      statements.push(...loyaltyCardRestoreStatements(c.env.DB, snapshot));
    } else if (row.action === "staff.delete") {
      const snapshot = before;
      if (!snapshot?.id)
        return fail(c, 409, "undo_data", "This entry has no account to restore.");
      const clash = await c.env.DB.prepare("SELECT 1 AS n FROM staff WHERE id <> ? AND (email = ? OR username = ?)").bind(snapshot.id, snapshot.email, snapshot.username).first();
      if (clash)
        return fail(c, 409, "undo_conflict", "That e-mail or username is now used by another account.");
      statements.push(c.env.DB.prepare(`UPDATE staff
              SET email = ?, username = ?, login_kind = ?, status = ?,
                  deleted_at = NULL, failed_attempts = 0, locked_until = NULL, updated_at = ?
            WHERE id = ?`).bind(snapshot.email, snapshot.username, snapshot.loginKind, snapshot.status === "suspended" ? "suspended" : "active", now, snapshot.id));
    } else if (row.action === "product.delete") {
      statements.push(c.env.DB.prepare("UPDATE products SET deleted_at = NULL, available = 1, updated_at = ? WHERE id = ?").bind(now, row.entity_id));
    } else if (row.action === "coupon.delete") {
      statements.push(c.env.DB.prepare("UPDATE coupons SET deleted_at = NULL, active = 1, updated_at = ? WHERE id = ?").bind(now, row.entity_id));
    } else if (row.action === "table.remove") {
      statements.push(c.env.DB.prepare("UPDATE cafe_tables SET deleted_at = NULL, updated_at = ? WHERE id = ?").bind(now, row.entity_id));
    } else if (row.action === "device.remove") {
      const snapshot = before;
      if (!snapshot?.device?.id)
        return fail(c, 409, "undo_data", "This entry has no device to restore.");
      statements.push(insertRow(c.env.DB, "devices", snapshot.device));
      if (snapshot.tableId)
        statements.push(c.env.DB.prepare("INSERT INTO cafe_table_devices (table_id, device_id) VALUES (?, ?)").bind(snapshot.tableId, snapshot.device.id));
    }
    statements.push(c.env.DB.prepare("UPDATE audit_log SET undone_at = ?, undone_by = ? WHERE id = ?").bind(now, staff.id, row.id));
    const reversal = await auditStatement(c.env.DB, {
      actorId: staff.id,
      actorRole: staff.role,
      actorName: staff.full_name,
      action: "audit.undo",
      entityType: row.entity_type,
      entityId: row.entity_id,
      after: { of: row.action, entryId: row.id }
    });
    statements.push(reversal.statement);
    try {
      await c.env.DB.batch(statements);
    } catch (error) {
      console.error("audit undo failed", row.action, error);
      return fail(c, 409, "undo_conflict", "Could not undo this action.");
    }
    if (receiptSnapshot)
      await receiptUndoRestock(c.env.DB, receiptSnapshot, staff.id);
    return c.json({ undone: true, action: row.action });
  });
}

// src/worker/backup.ts
var BACKUP_TABLES = [
  "staff",
  "settings",
  "device_types",
  "cafe_tables",
  "product_categories",
  "products",
  "devices",
  "cafe_table_devices",
  "shifts",
  "shift_tenders",
  "loyalty_customers",
  "bookings",
  "booking_devices",
  "play_sessions",
  "queue_entries",
  "session_devices",
  "orders",
  "order_items",
  "events",
  "event_tickets",
  "payments",
  "coupons",
  "coupon_targets",
  "coupon_redemptions",
  "receipts",
  "inventory_purchases",
  "inventory_movements",
  "finance_expenses",
  "finance_manual_entries",
  "loyalty_ledger",
  "audit_log",
  "report_runs",
  "backups"
];
var MAX_RESTORE_ROWS = 4000;
var MAX_RESTORE_BYTES = 8 * 1024 * 1024;
var quote = (name) => `"${name.replace(/"/g, '""')}"`;
var STAFF_REFS = {
  staff: ["created_by"],
  settings: ["updated_by"],
  shifts: ["staff_id", "closed_by"],
  bookings: ["created_by", "cancelled_by"],
  play_sessions: ["opened_by", "closed_by"],
  session_devices: ["added_by"],
  orders: ["created_by"],
  order_items: ["voided_by", "approval_by", "added_by"],
  events: ["created_by"],
  event_tickets: ["created_by"],
  payments: ["taken_by", "approved_by"],
  coupons: ["created_by"],
  coupon_redemptions: ["redeemed_by"],
  loyalty_customers: ["created_by"],
  queue_entries: ["created_by"],
  loyalty_ledger: ["actor_id"],
  receipts: ["issued_by"],
  report_runs: ["generated_by"],
  backups: ["created_by"],
  audit_log: ["actor_id"],
  inventory_purchases: ["created_by", "voided_by"],
  inventory_movements: ["actor_id"],
  finance_expenses: ["recorded_by", "deleted_by"],
  finance_manual_entries: ["recorded_by", "deleted_by"]
};
async function columnsOf(db, table) {
  const info = await db.prepare(`SELECT name, "notnull" FROM pragma_table_info('${table.replace(/'/g, "''")}')`).all();
  return info.results ?? [];
}
function registerBackup(app) {
  app.get("/api/admin/backup", async (c) => {
    if (c.get("staff").role !== "superadmin")
      return fail(c, 403, "role", "Only the owner can download a backup.");
    const tables = {};
    const counts = {};
    for (const table of BACKUP_TABLES) {
      const rows2 = await c.env.DB.prepare(`SELECT * FROM ${quote(table)}`).all();
      tables[table] = rows2.results ?? [];
      counts[table] = tables[table].length;
    }
    return c.json({
      app: "respawn-portal",
      version: 1,
      exportedAt: nowIso(),
      tables,
      counts
    });
  });
  app.post("/api/admin/restore", async (c) => {
    if (c.get("staff").role !== "superadmin")
      return fail(c, 403, "role", "Only the owner can restore a backup.");
    const contentLength = Number(c.req.header("Content-Length") ?? 0);
    if (contentLength > MAX_RESTORE_BYTES)
      return fail(c, 413, "too_large", "The backup file is larger than 8 MB.");
    const body = await c.req.json().catch(() => null);
    const data = body?.data;
    const confirm = body?.confirm;
    if (confirm !== "RESTORE")
      return fail(c, 400, "confirm", "Type RESTORE to confirm replacing the data.");
    if (!data || data.app !== "respawn-portal" || !data.tables)
      return fail(c, 400, "backup", "This is not a RESPAWN portal backup file.");
    const restoredSettings = Array.isArray(data.tables.settings) ? data.tables.settings : [];
    if (!restoredSettings.some((row) => row?.id === "default"))
      return fail(c, 400, "backup", "The backup has no settings row; restore refused.");
    const staff = c.get("staff");
    const restoredStaff = Array.isArray(data.tables.staff) ? data.tables.staff : [];
    const owner = restoredStaff.find((row) => row?.id === staff.id && row?.role === "superadmin");
    if (!owner)
      return fail(c, 400, "backup_owner", "The backup does not contain your owner account; restore refused.");
    let totalRows = 0;
    for (const table of BACKUP_TABLES) {
      const rows2 = data.tables[table];
      if (rows2 == null)
        continue;
      if (!Array.isArray(rows2))
        return fail(c, 400, "backup", `Table ${table} is not a list.`);
      totalRows += rows2.length;
    }
    if (totalRows > MAX_RESTORE_ROWS)
      return fail(c, 413, "too_large", "This backup is too large for the in-portal restore; use the command-line restore.");
    const staffIds = new Set(restoredStaff.map((row) => String(row?.id ?? "")));
    const currentToken = readCookie(c.req.raw, sessionCookieName) || c.req.header(sessionTokenHeader) || null;
    const now = nowIso();
    const statements = [];
    for (const table of [...BACKUP_TABLES].reverse())
      statements.push(c.env.DB.prepare(`DELETE FROM ${quote(table)}`));
    for (const table of BACKUP_TABLES) {
      const rows2 = data.tables[table];
      if (!Array.isArray(rows2) || rows2.length === 0)
        continue;
      const columns = await columnsOf(c.env.DB, table);
      if (!columns.length)
        return fail(c, 400, "backup", `Unknown table ${table}.`);
      for (const raw2 of rows2) {
        if (!raw2 || typeof raw2 !== "object")
          return fail(c, 400, "backup", `A row in ${table} is not an object.`);
        const row = raw2;
        for (const column of STAFF_REFS[table] ?? []) {
          const value = row[column];
          if (value == null || staffIds.has(String(value)))
            continue;
          const meta = columns.find((entry) => entry.name === column);
          if (!meta)
            continue;
          if (meta.notnull)
            return fail(c, 409, "backup_fk", `The backup's ${table}.${column} points at a missing staff account.`);
          row[column] = null;
        }
        const keys = columns.map((column) => column.name).filter((column) => (column in row));
        if (!keys.length)
          return fail(c, 400, "backup", `A row in ${table} has no known columns.`);
        statements.push(c.env.DB.prepare(`INSERT INTO ${quote(table)} (${keys.map(quote).join(", ")})
             VALUES (${keys.map(() => "?").join(", ")})`).bind(...keys.map((key) => row[key] ?? null)));
      }
    }
    if (currentToken) {
      const expires = new Date(Date.now() + sessionHours * 3600000).toISOString();
      statements.push(c.env.DB.prepare(`INSERT INTO staff_sessions
             (id, staff_id, token_hash, created_at, last_seen_at, expires_at)
           VALUES (?, ?, ?, ?, ?, ?)`).bind(crypto.randomUUID(), staff.id, await sha2562(currentToken), now, now, expires));
    }
    statements.push((await auditStatement(c.env.DB, {
      actorId: staff.id,
      actorRole: "superadmin",
      actorName: staff.full_name,
      action: "backup.restore",
      entityType: "settings",
      entityId: "default",
      after: { rows: totalRows, exportedAt: data.exportedAt ?? null }
    })).statement);
    try {
      await c.env.DB.batch(statements);
    } catch (error) {
      console.error("restore failed", error);
      return fail(c, 409, "restore", "The restore failed and nothing was changed.");
    }
    return c.json({ ok: true, rows: totalRows });
  });
}

// src/worker/finance.ts
var EXPENSE_CATEGORIES = [
  "rent",
  "electricity",
  "internet",
  "maintenance",
  "equipment",
  "salaries",
  "supplies",
  "marketing",
  "transport",
  "inventory_purchase",
  "other"
];
var isExpenseCategory = (value) => typeof value === "string" && EXPENSE_CATEGORIES.includes(value);
var expenseCategoryAr = {
  rent: "إيجار",
  electricity: "كهرباء",
  internet: "إنترنت",
  maintenance: "صيانة",
  equipment: "أجهزة ومعدات",
  salaries: "رواتب",
  supplies: "مستلزمات",
  marketing: "تسويق",
  transport: "نقل ومواصلات",
  inventory_purchase: "شراء مخزون",
  other: "أخرى"
};
var num2 = (value) => Number(value ?? 0);
function moneyText(settings, minor) {
  const decimals = settings.currency_decimals;
  return `${(minor / 10 ** decimals).toLocaleString("en-US", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals
  })} ${settings.currency_symbol}`;
}
function localHour(iso, timezone) {
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: timezone,
      hour: "2-digit",
      hour12: false
    }).formatToParts(new Date(iso));
    return Number(parts.find((part) => part.type === "hour")?.value ?? 0) % 24;
  } catch {
    return new Date(iso).getUTCHours();
  }
}
function daysBetween(fromDay, toDay) {
  const a = Date.parse(`${fromDay}T12:00:00Z`);
  const b = Date.parse(`${toDay}T12:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b))
    return 0;
  return Math.round((b - a) / DAY_MS);
}
async function computePeriod(db, from, to, startIso, endIso) {
  const [receipts, items, sessionTime, purchases, expenses, payments, outstanding, manual] = await Promise.all([
    db.prepare(`SELECT kind, COUNT(*) AS count, COALESCE(SUM(total_minor), 0) AS total,
                  COALESCE(SUM(refund_minor), 0) AS refunds
             FROM receipts
            WHERE voided_at IS NULL AND kind IN ('session','order')
              AND issued_at >= ? AND issued_at < ?
            GROUP BY kind`).bind(startIso, endIso).all(),
    db.prepare(`SELECT o.kind AS kind, COALESCE(SUM(oi.qty), 0) AS qty,
                  COALESCE(SUM(oi.line_total_minor), 0) AS amount,
                  COALESCE(SUM(oi.cogs_minor), 0) AS cogs
             FROM order_items oi
             JOIN orders o ON o.id = oi.order_id
             JOIN receipts r
               ON (r.order_id = o.id OR (r.session_id IS NOT NULL AND r.session_id = o.session_id))
            WHERE oi.status = 'active' AND o.status = 'settled'
              AND r.voided_at IS NULL AND r.kind IN ('session','order')
              AND r.issued_at >= ? AND r.issued_at < ?
            GROUP BY o.kind`).bind(startIso, endIso).all(),
    db.prepare(`SELECT COUNT(*) AS sessions, COALESCE(SUM(ps.billed_minutes), 0) AS minutes,
                  COALESCE(SUM(ps.time_amount_minor), 0) AS play
             FROM play_sessions ps
             JOIN receipts r ON r.session_id = ps.id
            WHERE ps.status = 'closed' AND r.voided_at IS NULL AND r.kind = 'session'
              AND r.issued_at >= ? AND r.issued_at < ?`).bind(startIso, endIso).first(),
    db.prepare(`SELECT COUNT(*) AS count, COALESCE(SUM(total_units), 0) AS units,
                  COALESCE(SUM(total_cost_minor), 0) AS cost
             FROM inventory_purchases
            WHERE voided_at IS NULL AND purchase_date >= ? AND purchase_date <= ?`).bind(from, to).first(),
    db.prepare(`SELECT category, COUNT(*) AS count, COALESCE(SUM(amount_minor), 0) AS amount
             FROM finance_expenses
            WHERE deleted_at IS NULL AND expense_date >= ? AND expense_date <= ?
            GROUP BY category
            ORDER BY amount DESC`).bind(from, to).all(),
    db.prepare(`SELECT COALESCE(SUM(CASE WHEN direction = 1 THEN amount_minor ELSE -amount_minor END), 0) AS net,
                  COALESCE(SUM(CASE WHEN direction = -1 THEN amount_minor ELSE 0 END), 0) AS refunds
             FROM payments
            WHERE voided_at IS NULL AND created_at >= ? AND created_at < ?`).bind(startIso, endIso).first(),
    db.prepare(`SELECT COALESCE(SUM(balance_minor), 0) AS total
             FROM play_sessions WHERE status = 'closed' AND balance_minor > 0`).first(),
    db.prepare(`SELECT COALESCE(SUM(paid_minor), 0) AS paid,
                  COALESCE(SUM(received_minor), 0) AS received,
                  COALESCE(SUM(CASE WHEN activity = 'cafe' THEN paid_minor ELSE 0 END), 0) AS cafe_paid,
                  COALESCE(SUM(CASE WHEN activity = 'devices' THEN paid_minor ELSE 0 END), 0) AS devices_paid,
                  COALESCE(SUM(CASE WHEN paid_minor > received_minor THEN paid_minor - received_minor ELSE 0 END), 0) AS unpaid
             FROM finance_manual_entries
            WHERE deleted_at IS NULL AND entry_date >= ? AND entry_date <= ?`).bind(from, to).first()
  ]);
  const byKind = new Map((receipts.results ?? []).map((row) => [row.kind, { count: num2(row.count), total: num2(row.total) }]));
  const sessionRevenueMinor = byKind.get("session")?.total ?? 0;
  const orderRevenueMinor = byKind.get("order")?.total ?? 0;
  const manualPaidMinor = num2(manual?.paid);
  const manualReceivedMinor = num2(manual?.received);
  const manualCafePaidMinor = num2(manual?.cafe_paid);
  const manualDevicesPaidMinor = num2(manual?.devices_paid);
  const manualUnpaidMinor = num2(manual?.unpaid);
  const revenueMinor = sessionRevenueMinor + orderRevenueMinor + manualPaidMinor;
  let sessionCogs = 0;
  let cafeCogs = 0;
  let itemsQty = 0;
  let itemsAmount = 0;
  for (const row of items.results ?? []) {
    itemsQty += num2(row.qty);
    itemsAmount += num2(row.amount);
    if (row.kind === "session")
      sessionCogs += num2(row.cogs);
    else
      cafeCogs += num2(row.cogs);
  }
  const cogsMinor = sessionCogs + cafeCogs;
  const playTimeRevenueMinor = num2(sessionTime?.play);
  const adjustmentsMinor = revenueMinor - manualPaidMinor - playTimeRevenueMinor - itemsAmount;
  const grossProfitMinor = revenueMinor - cogsMinor;
  const expensesByCategory = (expenses.results ?? []).map((row) => ({
    category: row.category,
    amountMinor: num2(row.amount),
    count: num2(row.count)
  }));
  const totalExpenseRecords = expensesByCategory.reduce((sum, entry) => sum + entry.amountMinor, 0);
  const inventoryPurchaseExpensesMinor = expensesByCategory.filter((entry) => entry.category === "inventory_purchase").reduce((sum, entry) => sum + entry.amountMinor, 0);
  const operatingExpensesMinor = totalExpenseRecords - inventoryPurchaseExpensesMinor;
  const netProfitMinor = grossProfitMinor - operatingExpensesMinor;
  return {
    from,
    to,
    revenueMinor,
    sessionRevenueMinor,
    orderRevenueMinor,
    playTimeRevenueMinor,
    cafeItemsRevenueMinor: itemsAmount,
    adjustmentsMinor,
    cogsMinor,
    sessionCogsMinor: sessionCogs,
    cafeCogsMinor: cafeCogs,
    grossProfitMinor,
    grossMarginBp: revenueMinor > 0 ? Math.round(grossProfitMinor * 1e4 / revenueMinor) : null,
    operatingExpensesMinor,
    inventoryPurchaseExpensesMinor,
    totalExpensesMinor: operatingExpensesMinor + inventoryPurchaseExpensesMinor,
    netProfitMinor,
    netMarginBp: revenueMinor > 0 ? Math.round(netProfitMinor * 1e4 / revenueMinor) : null,
    inventoryPurchasesMinor: num2(purchases?.cost),
    inventoryPurchasedUnits: num2(purchases?.units),
    inventoryPurchaseCount: num2(purchases?.count),
    cashNetMinor: num2(payments?.net) + manualReceivedMinor,
    refundsMinor: num2(payments?.refunds),
    itemsSoldQty: itemsQty,
    sessionsCount: num2(sessionTime?.sessions),
    ordersCount: byKind.get("order")?.count ?? 0,
    receiptsCount: (byKind.get("session")?.count ?? 0) + (byKind.get("order")?.count ?? 0),
    billedMinutes: num2(sessionTime?.minutes),
    outstandingMinor: num2(outstanding?.total) + manualUnpaidMinor,
    manualPaidMinor,
    manualReceivedMinor,
    manualCafePaidMinor,
    manualDevicesPaidMinor,
    manualUnpaidMinor,
    expensesByCategory
  };
}
async function computeDailySeries(db, range) {
  const [revenueRows, itemRows, expenseRows, purchaseRows, manualRows] = await Promise.all([
    db.prepare(`SELECT seq_date AS date, COALESCE(SUM(total_minor), 0) AS total
           FROM receipts
          WHERE voided_at IS NULL AND kind IN ('session','order')
            AND issued_at >= ? AND issued_at < ?
          GROUP BY seq_date`).bind(range.startIso, range.endIso).all(),
    db.prepare(`SELECT r.seq_date AS date, COALESCE(SUM(oi.line_total_minor), 0) AS items,
                COALESCE(SUM(oi.cogs_minor), 0) AS cogs
           FROM order_items oi
           JOIN orders o ON o.id = oi.order_id
           JOIN receipts r
             ON (r.order_id = o.id OR (r.session_id IS NOT NULL AND r.session_id = o.session_id))
          WHERE oi.status = 'active' AND o.status = 'settled'
            AND r.voided_at IS NULL AND r.kind IN ('session','order')
            AND r.issued_at >= ? AND r.issued_at < ?
          GROUP BY r.seq_date`).bind(range.startIso, range.endIso).all(),
    db.prepare(`SELECT expense_date AS date,
                COALESCE(SUM(CASE WHEN category = 'inventory_purchase' THEN 0 ELSE amount_minor END), 0) AS operating
           FROM finance_expenses
          WHERE deleted_at IS NULL AND expense_date >= ? AND expense_date <= ?
          GROUP BY expense_date`).bind(range.from, range.to).all(),
    db.prepare(`SELECT purchase_date AS date, COALESCE(SUM(total_cost_minor), 0) AS cost
           FROM inventory_purchases
          WHERE voided_at IS NULL AND purchase_date >= ? AND purchase_date <= ?
          GROUP BY purchase_date`).bind(range.from, range.to).all(),
    db.prepare(`SELECT entry_date AS date, COALESCE(SUM(paid_minor), 0) AS paid
           FROM finance_manual_entries
          WHERE deleted_at IS NULL AND entry_date >= ? AND entry_date <= ?
          GROUP BY entry_date`).bind(range.from, range.to).all()
  ]);
  const revenueByDay = new Map((revenueRows.results ?? []).map((row) => [row.date, num2(row.total)]));
  for (const row of manualRows.results ?? [])
    revenueByDay.set(row.date, (revenueByDay.get(row.date) ?? 0) + num2(row.paid));
  const itemsByDay = new Map((itemRows.results ?? []).map((row) => [row.date, { items: num2(row.items), cogs: num2(row.cogs) }]));
  const expenseByDay = new Map((expenseRows.results ?? []).map((row) => [row.date, num2(row.operating)]));
  const purchaseByDay = new Map((purchaseRows.results ?? []).map((row) => [row.date, num2(row.cost)]));
  const series = [];
  for (let index = 0;index < range.days; index += 1) {
    const date = shiftDate(range.from, index);
    const revenueMinor = revenueByDay.get(date) ?? 0;
    const dayItems = itemsByDay.get(date) ?? { items: 0, cogs: 0 };
    const cogsMinor = dayItems.cogs;
    const operating = expenseByDay.get(date) ?? 0;
    const gross = revenueMinor - cogsMinor;
    series.push({
      date,
      revenueMinor,
      itemsMinor: dayItems.items,
      cogsMinor,
      grossProfitMinor: gross,
      operatingExpensesMinor: operating,
      netProfitMinor: gross - operating,
      inventoryPurchasesMinor: purchaseByDay.get(date) ?? 0
    });
  }
  return series;
}
async function loadAnalytics(db, settings, range, current, series) {
  const today = localDate(settings);
  const [
    productRows,
    hourlyRows,
    shiftRows,
    items,
    purchasesAll,
    openingValue,
    movementRows,
    adjustmentRows,
    consoleRows,
    sessionsRows,
    typeRows,
    deviceStatusRows
  ] = await Promise.all([
    db.prepare(`SELECT oi.product_id AS product_id, oi.name_snapshot AS name,
                COALESCE(MAX(oi.category_snapshot), '') AS category,
                COALESCE(SUM(oi.qty), 0) AS qty,
                COALESCE(SUM(oi.line_total_minor), 0) AS revenue,
                COALESCE(SUM(oi.cogs_minor), 0) AS cogs
           FROM order_items oi
           JOIN orders o ON o.id = oi.order_id
           JOIN receipts r
             ON (r.order_id = o.id OR (r.session_id IS NOT NULL AND r.session_id = o.session_id))
          WHERE oi.status = 'active' AND o.status = 'settled'
            AND r.voided_at IS NULL AND r.kind IN ('session','order')
            AND r.issued_at >= ? AND r.issued_at < ?
          GROUP BY oi.product_id, oi.name_snapshot
          ORDER BY revenue DESC, qty DESC`).bind(range.startIso, range.endIso).all(),
    db.prepare(`SELECT issued_at, total_minor FROM receipts
          WHERE voided_at IS NULL AND kind IN ('session','order')
            AND issued_at >= ? AND issued_at < ?`).bind(range.startIso, range.endIso).all(),
    db.prepare(`SELECT p.shift_id AS shift_id, sh.opened_at AS opened_at, sh.closed_at AS closed_at,
                sh.status AS status, s.full_name AS staff_name,
                COALESCE(SUM(CASE WHEN p.direction = 1 THEN p.amount_minor ELSE -p.amount_minor END), 0) AS net
           FROM payments p
           JOIN shifts sh ON sh.id = p.shift_id
           LEFT JOIN staff s ON s.id = sh.staff_id
          WHERE p.voided_at IS NULL AND p.shift_id IS NOT NULL
            AND p.created_at >= ? AND p.created_at < ?
          GROUP BY p.shift_id, sh.opened_at, sh.closed_at, sh.status, s.full_name
          ORDER BY sh.opened_at DESC
          LIMIT 60`).bind(range.startIso, range.endIso).all(),
    loadInventoryItems(db, range),
    listPurchases(db, { includeVoided: false, limit: 2000 }),
    db.prepare("SELECT COALESCE(SUM(value_delta_minor), 0) AS total FROM inventory_movements WHERE created_at < ?").bind(range.startIso).first(),
    db.prepare(`SELECT created_at, value_delta_minor FROM inventory_movements
          WHERE created_at >= ? AND created_at < ?
          ORDER BY created_at`).bind(range.startIso, range.endIso).all(),
    db.prepare(`SELECT m.id, m.product_id, p.name AS product_name, m.qty_delta, m.unit_cost_micros,
                m.value_delta_minor, m.qty_after, m.note, m.created_at, s.full_name AS actor_name
           FROM inventory_movements m
           LEFT JOIN products p ON p.id = m.product_id
           LEFT JOIN staff s ON s.id = m.actor_id
          WHERE m.kind = 'adjustment' AND m.created_at >= ? AND m.created_at < ?
          ORDER BY m.created_at DESC
          LIMIT 100`).bind(range.startIso, range.endIso).all(),
    db.prepare(`SELECT d.id, d.label, dt.code AS type_code, dt.name AS type_name,
                COUNT(DISTINCT sd.session_id) AS sessions,
                COALESCE(SUM(sd.minutes_billed), 0) AS minutes,
                COALESCE(SUM(sd.amount_minor), 0) AS amount
           FROM session_devices sd
           JOIN play_sessions ps ON ps.id = sd.session_id
           JOIN receipts r ON r.session_id = ps.id
           JOIN devices d ON d.id = sd.device_id
           JOIN device_types dt ON dt.id = d.device_type_id
          WHERE ps.status = 'closed' AND r.voided_at IS NULL AND r.kind = 'session'
            AND r.issued_at >= ? AND r.issued_at < ?
          GROUP BY d.id, d.label, dt.code, dt.name
          ORDER BY minutes DESC, amount DESC`).bind(range.startIso, range.endIso).all(),
    db.prepare(`SELECT ps.started_at, ps.time_amount_minor, COALESCE(ps.billed_minutes, 0) AS minutes
           FROM play_sessions ps
           JOIN receipts r ON r.session_id = ps.id
          WHERE ps.status = 'closed' AND r.voided_at IS NULL AND r.kind = 'session'
            AND r.issued_at >= ? AND r.issued_at < ?`).bind(range.startIso, range.endIso).all(),
    db.prepare(`SELECT dt.code, dt.name, COUNT(DISTINCT sd.session_id) AS sessions,
                COALESCE(SUM(sd.minutes_billed), 0) AS minutes,
                COALESCE(SUM(sd.amount_minor), 0) AS amount
           FROM session_devices sd
           JOIN play_sessions ps ON ps.id = sd.session_id
           JOIN receipts r ON r.session_id = ps.id
           JOIN devices d ON d.id = sd.device_id
           JOIN device_types dt ON dt.id = d.device_type_id
          WHERE ps.status = 'closed' AND r.voided_at IS NULL AND r.kind = 'session'
            AND r.issued_at >= ? AND r.issued_at < ?
          GROUP BY dt.id, dt.code, dt.name
          ORDER BY amount DESC`).bind(range.startIso, range.endIso).all(),
    db.prepare(`SELECT status, COUNT(*) AS n FROM devices WHERE deleted_at IS NULL GROUP BY status`).all()
  ]);
  const productSales = (productRows.results ?? []).map((row) => {
    const revenue = num2(row.revenue);
    const cogs = num2(row.cogs);
    const profit = revenue - cogs;
    return {
      productId: row.product_id,
      name: row.name,
      category: row.category ?? "",
      qty: num2(row.qty),
      revenueMinor: revenue,
      cogsMinor: cogs,
      profitMinor: profit,
      marginBp: revenue > 0 ? Math.round(profit * 1e4 / revenue) : null
    };
  });
  const byCategoryMap = new Map;
  for (const row of productSales) {
    const name = row.category || "أخرى";
    const entry = byCategoryMap.get(name) ?? { name, qty: 0, revenueMinor: 0, profitMinor: 0 };
    entry.qty += row.qty;
    entry.revenueMinor += row.revenueMinor;
    entry.profitMinor += row.profitMinor;
    byCategoryMap.set(name, entry);
  }
  const monthMap = new Map;
  for (const day of series) {
    const month = day.date.slice(0, 7);
    const entry = monthMap.get(month) ?? { month, revenueMinor: 0, cogsMinor: 0, netProfitMinor: 0 };
    entry.revenueMinor += day.revenueMinor;
    entry.cogsMinor += day.cogsMinor;
    entry.netProfitMinor += day.netProfitMinor;
    monthMap.set(month, entry);
  }
  const hourSales = new Map;
  for (const row of hourlyRows.results ?? []) {
    const hour = localHour(row.issued_at, settings.timezone);
    const entry = hourSales.get(hour) ?? { revenueMinor: 0, sessions: 0 };
    entry.revenueMinor += num2(row.total_minor);
    entry.sessions += 1;
    hourSales.set(hour, entry);
  }
  const salesByHour = Array.from({ length: 24 }, (_, hour) => ({
    hour,
    revenueMinor: hourSales.get(hour)?.revenueMinor ?? 0,
    sessions: hourSales.get(hour)?.sessions ?? 0
  }));
  const peakMap = new Map;
  for (const row of sessionsRows.results ?? []) {
    const hour = localHour(row.started_at, settings.timezone);
    const entry = peakMap.get(hour) ?? { sessions: 0, minutes: 0, revenueMinor: 0 };
    entry.sessions += 1;
    entry.minutes += num2(row.minutes);
    entry.revenueMinor += num2(row.time_amount_minor);
    peakMap.set(hour, entry);
  }
  const peakHours = Array.from(peakMap, ([hour, value]) => ({ hour, ...value })).sort((a, b) => b.sessions - a.sessions || b.minutes - a.minutes);
  const tracked = items.filter((item) => item.trackStock);
  const inventoryValueMinor2 = items.reduce((sum, item) => sum + item.inventoryValueMinor, 0);
  const fastMoving = tracked.filter((item) => item.soldQty > 0).sort((a, b) => b.soldQty - a.soldQty).slice(0, 8).map((item) => ({
    id: item.id,
    name: item.name,
    soldQty: item.soldQty,
    stockQty: item.stockQty,
    daysCover: item.soldQty > 0 ? Math.round(item.stockQty / item.soldQty * range.days) : null
  }));
  const slowMoving = tracked.filter((item) => item.stockQty > 0 && item.soldQty === 0).sort((a, b) => b.inventoryValueMinor - a.inventoryValueMinor).slice(0, 12).map((item) => ({
    id: item.id,
    name: item.name,
    stockQty: item.stockQty,
    inventoryValueMinor: item.inventoryValueMinor,
    lastPurchaseDate: item.lastPurchaseDate
  }));
  const lowStock = tracked.filter((item) => item.stockQty > 0 && item.stockQty <= item.lowStockLevel).map((item) => ({ id: item.id, name: item.name, stockQty: item.stockQty, lowStockLevel: item.lowStockLevel }));
  const outOfStock = tracked.filter((item) => item.stockQty <= 0).map((item) => ({ id: item.id, name: item.name, lastPurchaseDate: item.lastPurchaseDate }));
  const overstocked = tracked.filter((item) => {
    if (item.stockQty <= 0)
      return false;
    if (item.soldQty === 0)
      return item.stockQty >= 12;
    const daysCover = item.stockQty / item.soldQty * range.days;
    return item.stockQty >= 12 && daysCover > 60;
  }).sort((a, b) => b.inventoryValueMinor - a.inventoryValueMinor).slice(0, 10).map((item) => ({
    id: item.id,
    name: item.name,
    stockQty: item.stockQty,
    soldQty: item.soldQty,
    inventoryValueMinor: item.inventoryValueMinor,
    daysCover: item.soldQty > 0 ? Math.round(item.stockQty / item.soldQty * range.days) : null
  }));
  const costIncreased = items.filter((item) => item.costIncreased).sort((a, b) => (b.costChangeBp ?? 0) - (a.costChangeBp ?? 0)).map((item) => ({
    id: item.id,
    name: item.name,
    previousCostMicros: item.previousCostMicros ?? 0,
    latestCostMicros: item.latestCostMicros ?? 0,
    avgCostMicros: item.avgCostMicros,
    costChangeBp: item.costChangeBp,
    priceMinor: item.priceMinor,
    marginBp: item.marginBp
  }));
  const expiring = purchasesAll.filter((purchase) => purchase.expirationDate && !purchase.voidedAt).map((purchase) => ({
    productId: purchase.productId,
    productName: purchase.productName,
    expirationDate: purchase.expirationDate,
    daysLeft: daysBetween(today, purchase.expirationDate),
    totalUnits: purchase.totalUnits,
    purchaseDate: purchase.purchaseDate
  })).filter((entry) => entry.daysLeft <= 30).sort((a, b) => a.daysLeft - b.daysLeft).slice(0, 20);
  const valueByDay = new Map;
  for (const row of movementRows.results ?? []) {
    const day = localDate(settings, new Date(row.created_at));
    valueByDay.set(day, (valueByDay.get(day) ?? 0) + num2(row.value_delta_minor));
  }
  let running = num2(openingValue?.total);
  const inventoryValueSeries = series.map((day) => {
    running += valueByDay.get(day.date) ?? 0;
    return { date: day.date, inventoryValueMinor: running };
  });
  const adjustments = (adjustmentRows.results ?? []).map((row) => ({
    id: row.id,
    productId: row.product_id,
    productName: row.product_name ?? "",
    qtyDelta: num2(row.qty_delta),
    valueDeltaMinor: num2(row.value_delta_minor),
    qtyAfter: num2(row.qty_after),
    note: row.note,
    actorName: row.actor_name ?? "",
    createdAt: row.created_at
  }));
  const stockLossMinor = adjustments.filter((entry) => entry.qtyDelta < 0).reduce((sum, entry) => sum + Math.min(0, entry.valueDeltaMinor), 0);
  const activeDevices = (deviceStatusRows.results ?? []).filter((row) => row.status === "available").reduce((sum, row) => sum + num2(row.n), 0);
  const maintenanceDevices = (deviceStatusRows.results ?? []).filter((row) => row.status === "maintenance").reduce((sum, row) => sum + num2(row.n), 0);
  const retiredDevices = (deviceStatusRows.results ?? []).filter((row) => row.status === "retired").reduce((sum, row) => sum + num2(row.n), 0);
  const availableMinutesPerDevice = range.days * 24 * 60;
  const consoles = (consoleRows.results ?? []).map((row) => ({
    id: row.id,
    label: row.label,
    typeCode: row.type_code,
    typeName: row.type_name,
    sessions: num2(row.sessions),
    minutes: num2(row.minutes),
    revenueMinor: num2(row.amount),
    utilizationBp: availableMinutesPerDevice > 0 ? Math.round(num2(row.minutes) * 1e4 / availableMinutesPerDevice) : 0
  }));
  const totalSessionMinutes = consoles.reduce((sum, row) => sum + row.minutes, 0);
  const fleetCapacityMinutes = activeDevices * availableMinutesPerDevice;
  const utilizationBp = fleetCapacityMinutes > 0 ? Math.round(totalSessionMinutes * 1e4 / fleetCapacityMinutes) : 0;
  return {
    today,
    range,
    series,
    productSales,
    monthly: Array.from(monthMap.values()),
    salesByHour,
    shifts: (shiftRows.results ?? []).map((row) => ({
      id: row.shift_id,
      openedAt: row.opened_at,
      closedAt: row.closed_at,
      status: row.status,
      staffName: row.staff_name ?? "",
      netMinor: num2(row.net)
    })),
    categories: Array.from(byCategoryMap.values()).sort((a, b) => b.revenueMinor - a.revenueMinor),
    activity: {
      playTimeRevenueMinor: current.playTimeRevenueMinor,
      sessionItemsRevenueMinor: Math.max(0, current.sessionRevenueMinor - current.playTimeRevenueMinor),
      counterRevenueMinor: current.orderRevenueMinor,
      sessionRevenueMinor: current.sessionRevenueMinor,
      orderRevenueMinor: current.orderRevenueMinor,
      sessionCogsMinor: current.sessionCogsMinor,
      cafeCogsMinor: current.cafeCogsMinor
    },
    inventory: {
      items,
      summary: {
        totalItems: items.length,
        trackedItems: tracked.length,
        totalStockUnits: tracked.reduce((sum, item) => sum + item.stockQty, 0),
        inventoryValueMinor: inventoryValueMinor2,
        lowStockCount: lowStock.length,
        outOfStockCount: outOfStock.length,
        stockLossMinor
      },
      fastMoving,
      slowMoving,
      lowStock,
      outOfStock,
      overstocked,
      costIncreased,
      expiring,
      valueSeries: inventoryValueSeries,
      adjustments
    },
    playstation: {
      sessions: current.sessionsCount,
      billedMinutes: current.billedMinutes,
      timeRevenueMinor: current.playTimeRevenueMinor,
      activeDevices,
      maintenanceDevices,
      retiredDevices,
      utilizationBp,
      availableMinutesPerDevice,
      consoles,
      peakHours: peakHours.slice(0, 8),
      byType: (typeRows.results ?? []).map((row) => ({
        code: row.code,
        name: row.name,
        sessions: num2(row.sessions),
        minutes: num2(row.minutes),
        revenueMinor: num2(row.amount)
      }))
    }
  };
}
function buildAlerts(analytics, current) {
  const alerts = [];
  for (const item of analytics.inventory.outOfStock.slice(0, 10))
    alerts.push({ severity: "danger", code: "out_of_stock", data: { productName: item.name } });
  for (const item of analytics.inventory.lowStock.slice(0, 10))
    alerts.push({
      severity: "warn",
      code: "low_stock",
      data: { productName: item.name, stockQty: item.stockQty, lowStockLevel: item.lowStockLevel }
    });
  for (const batch of analytics.inventory.expiring.slice(0, 8))
    alerts.push({
      severity: batch.daysLeft < 0 ? "danger" : "warn",
      code: batch.daysLeft < 0 ? "expired" : "expiring",
      data: {
        productName: batch.productName,
        expirationDate: batch.expirationDate,
        daysLeft: batch.daysLeft,
        totalUnits: batch.totalUnits
      }
    });
  for (const item of analytics.inventory.costIncreased.slice(0, 8))
    alerts.push({
      severity: "info",
      code: "cost_increased",
      data: { productName: item.name, costChangeBp: item.costChangeBp }
    });
  for (const item of analytics.inventory.items.filter((entry) => entry.trackStock && entry.marginBp !== null && entry.marginBp < 0).slice(0, 8))
    alerts.push({
      severity: "danger",
      code: "loss_item",
      data: { productName: item.name, marginBp: item.marginBp }
    });
  if (current.outstandingMinor > 0)
    alerts.push({ severity: "warn", code: "outstanding", data: { amountMinor: current.outstandingMinor } });
  return alerts;
}
function buildRecommendations(settings, analytics, current, previous) {
  const out = [];
  const fmt = (minor) => moneyText(settings, minor);
  const days = analytics.range.days;
  const rangeDays = Math.max(1, days);
  const confidenceForDays = () => days >= 21 ? "high" : days >= 7 ? "moderate" : "limited";
  for (const item of analytics.inventory.items) {
    if (!item.trackStock || item.soldQty <= 0)
      continue;
    const dailyRate = item.soldQty / rangeDays;
    const daysCover = dailyRate > 0 ? item.stockQty / dailyRate : Infinity;
    if (daysCover > 7 || item.stockQty <= 0)
      continue;
    const weeklyNeed = Math.max(1, Math.ceil(dailyRate * 7));
    out.push({
      id: `reorder:${item.id}`,
      area: "inventory",
      severity: daysCover <= 2 ? "high" : "medium",
      confidence: confidenceForDays(),
      finding: `«${item.name}» ينفد قريبًا من المخزون.`,
      evidence: `المتبقي ${item.stockQty} وحدة، والمبيعات ${item.soldQty} وحدة خلال ${days} يومًا (معدل ${dailyRate.toFixed(1)} وحدة يوميًا، تكفي نحو ${Math.max(0, Math.floor(daysCover))} يوم).`,
      explanation: "نفاد صنف مطلوب يوقف مبيعاته حتى وصول طلب جديد، ويحوّل الزبائن إلى بديل.",
      recommendation: `اطلب نحو ${Math.max(weeklyNeed, item.lowStockLevel || 0)} وحدة لتغطية أسبوع قادم، بعد مراجعة الكمية مع المورد.`,
      expectedImpact: `حماية مبيعات يومية تقارب ${fmt(Math.round(dailyRate * item.profitPerUnitMinor))} من الربح إن استمر الطلب بالمعدل الحالي.`
    });
  }
  for (const item of analytics.inventory.slowMoving.slice(0, 5)) {
    out.push({
      id: `slow:${item.id}`,
      area: "inventory",
      severity: "low",
      confidence: "moderate",
      finding: `«${item.name}» راكد في المخزون بدون مبيعات.`,
      evidence: `يوجد ${item.stockQty} وحدة بقيمة ${fmt(item.inventoryValueMinor)}، ولم تُبع أي وحدة خلال ${days} يومًا.`,
      explanation: "المخزون الراكد يحتجز رأس المال وقد تنتهي صلاحيته قبل بيعه.",
      recommendation: "راجع سعر البيع أو اعرضه ضمن عرض أو خفّض كمية الشراء القادمة لهذا الصنف.",
      expectedImpact: `تحرير مخزون بقيمة ${fmt(item.inventoryValueMinor)} عند تصريفه.`
    });
  }
  for (const item of analytics.inventory.costIncreased.slice(0, 5)) {
    const previousCost = item.previousCostMicros / 1e6;
    const latestCost = item.latestCostMicros / 1e6;
    out.push({
      id: `cost:${item.id}`,
      area: "inventory",
      severity: "medium",
      confidence: item.previousCostMicros > 0 ? "high" : "limited",
      finding: `تكلفة شراء «${item.name}» ارتفعت.`,
      evidence: `تكلفة الوحدة ارتفعت من ${moneyText(settings, Math.round(previousCost))} إلى ${moneyText(settings, Math.round(latestCost))} (${item.costChangeBp !== null ? (item.costChangeBp / 100).toFixed(1) : "0"}%).`,
      explanation: "ارتفاع التكلفة يقلص هامش الربح إن بقي سعر البيع ثابتًا.",
      recommendation: "راجع سعر البيع أو المورد. النظام لا يغيّر الأسعار تلقائيًا؛ القرار للإدارة.",
      expectedImpact: null
    });
  }
  for (const item of analytics.inventory.items) {
    if (item.soldQty <= 0 || item.marginBp === null)
      continue;
    if (item.marginBp < 0) {
      out.push({
        id: `loss:${item.id}`,
        area: "inventory",
        severity: "high",
        confidence: confidenceForDays(),
        finding: `«${item.name}» يُباع بخسارة.`,
        evidence: `سعر البيع ${fmt(item.priceMinor)} وتكلفة الوحدة ${fmt(item.unitCostMinor)}، أي خسارة ${fmt(Math.abs(item.profitPerUnitMinor))} للوحدة، و${item.soldQty} وحدة مباعة خلال الفترة.`,
        explanation: "كل عملية بيع لهذا الصنف تزيد الخسارة.",
        recommendation: "راجع سعر البيع أو التكلفة فورًا، وأوقف الشراء بهذه التكلفة حتى اعتماد السعر.",
        expectedImpact: `إيقاف خسارة ${fmt(Math.abs(item.profitMinor))} على مبيعات الفترة إن عُدّل السعر أو التكلفة.`
      });
    } else if (item.marginBp < 2000) {
      out.push({
        id: `lowmargin:${item.id}`,
        area: "inventory",
        severity: "low",
        confidence: confidenceForDays(),
        finding: `هامش ربح «${item.name}» منخفض.`,
        evidence: `هامش الربح ${(item.marginBp / 100).toFixed(1)}% (ربح ${fmt(item.profitPerUnitMinor)} للوحدة) على ${item.soldQty} وحدة.`,
        explanation: "الهامش المنخفض يترك أثرًا محدودًا في تغطية المصروفات الثابتة.",
        recommendation: "قارن السعر بالسوق وراجع تكلفة الشراء قبل تثبيت السعر.",
        expectedImpact: null
      });
    }
  }
  if (previous.revenueMinor > 0) {
    const revenueShift = changeBp(current.revenueMinor, previous.revenueMinor);
    if (revenueShift !== null && revenueShift <= -1000) {
      out.push({
        id: "revenue_down",
        area: "financial",
        severity: "high",
        confidence: previous.receiptsCount >= 5 ? "high" : "moderate",
        finding: "الإيراد انخفض مقارنة بالفترة السابقة.",
        evidence: `الإيراد ${fmt(current.revenueMinor)} مقابل ${fmt(previous.revenueMinor)} في الفترة السابقة (${(revenueShift / 100).toFixed(1)}%).`,
        explanation: "انخفاض الإيراد يقلص الربح الإجمالي وقدرته على تغطية المصروفات الثابتة.",
        recommendation: "راجع الأيام الأقل إيرادًا وساعات الذروة، واقترح عروضًا في الأوقات الهادئة.",
        expectedImpact: null
      });
    }
  }
  if (previous.operatingExpensesMinor > 0) {
    const expenseShift = changeBp(current.operatingExpensesMinor, previous.operatingExpensesMinor);
    if (expenseShift !== null && expenseShift >= 1500) {
      out.push({
        id: "expenses_up",
        area: "financial",
        severity: "medium",
        confidence: previous.expensesByCategory.length > 0 ? "high" : "moderate",
        finding: "المصروفات التشغيلية ارتفعت مقارنة بالفترة السابقة.",
        evidence: `المصروفات ${fmt(current.operatingExpensesMinor)} مقابل ${fmt(previous.operatingExpensesMinor)} (${(expenseShift / 100).toFixed(1)}%).`,
        explanation: "ارتفاع المصروفات يخفض صافي الربح حتى لو بقي الإيراد ثابتًا.",
        recommendation: "راجع أكبر بند مصروف وحدد ما إذا كان متكررًا أم استثنائيًا.",
        expectedImpact: null
      });
    }
  }
  if (current.operatingExpensesMinor > 0 && current.expensesByCategory.length > 1) {
    const top = current.expensesByCategory.filter((entry) => entry.category !== "inventory_purchase").sort((a, b) => b.amountMinor - a.amountMinor)[0];
    if (top && top.amountMinor * 100 >= current.operatingExpensesMinor * 40) {
      const share = Math.round(top.amountMinor * 100 / current.operatingExpensesMinor);
      out.push({
        id: `expense_category:${top.category}`,
        area: "financial",
        severity: "low",
        confidence: "moderate",
        finding: `بند «${expenseCategoryAr[top.category] ?? top.category}» يشكل نسبة كبيرة من المصروفات.`,
        evidence: `${fmt(top.amountMinor)} من أصل ${fmt(current.operatingExpensesMinor)} مصروفات تشغيلية (${share}%).`,
        explanation: "تركيز المصروفات في بند واحد يجعل الربح حساسًا لأي زيادة فيه.",
        recommendation: "راجع هذا البند وابحث عن بديل أو خطة لتقليل استهلاكه.",
        expectedImpact: null
      });
    }
  }
  const topRevenue = [...analytics.productSales].sort((a, b) => b.revenueMinor - a.revenueMinor).slice(0, 5);
  for (const row of topRevenue) {
    if (row.marginBp === null || row.marginBp >= 1500 || row.cogsMinor <= 0)
      continue;
    out.push({
      id: `highrev:${row.productId ?? row.name}`,
      area: "financial",
      severity: "medium",
      confidence: "moderate",
      finding: `«${row.name}» يحقق مبيعات كبيرة بربح قليل.`,
      evidence: `إيراد ${fmt(row.revenueMinor)} من ${row.qty} وحدة، وتكلفة ${fmt(row.cogsMinor)}، وربح ${fmt(row.profitMinor)} (هامش ${(row.marginBp / 100).toFixed(1)}%).`,
      explanation: "المبيعات الكبيرة لا تعني ربحًا كبيرًا إذا كانت التكلفة قريبة من السعر.",
      recommendation: "راجع السعر أو حجم العبوة أو المورد لهذا الصنف.",
      expectedImpact: null
    });
  }
  if (current.revenueMinor > 0) {
    const playShare = Math.round(current.playTimeRevenueMinor * 100 / current.revenueMinor);
    if (playShare >= 5) {
      const dimension = playShare >= 70 ? "أكثر" : playShare <= 30 ? "أقل" : "متوازن";
      out.push({
        id: "activity_share",
        area: "financial",
        severity: "low",
        confidence: "moderate",
        finding: `مساهمة وقت اللعب في الإيراد ${dimension} من المتوسط.`,
        evidence: `وقت اللعب ${fmt(current.playTimeRevenueMinor)} من إجمالي ${fmt(current.revenueMinor)} إيرادًا (${playShare}%)، ومبيعات الكافيه من الجلسات ${fmt(Math.max(0, current.sessionRevenueMinor - current.playTimeRevenueMinor))}.`,
        explanation: "معرفة مصدر الإيراد تساعد في توجيه العروض والتسعير.",
        recommendation: playShare >= 70 ? "شجّع بيع المشروبات والإضافات داخل الجلسات لرفع الربح." : "راجع أسعار الوقت وساعات الذروة لرفع مساهمة أجهزة البلايستيشن.",
        expectedImpact: null
      });
    }
  }
  if (analytics.playstation.peakHours.length > 0 && analytics.playstation.sessions >= 3) {
    const peak = analytics.playstation.peakHours[0];
    out.push({
      id: "peak_hours",
      area: "operational",
      severity: "low",
      confidence: "moderate",
      finding: `ذروة استخدام الأجهزة تبدأ الساعة ${String(peak.hour).padStart(2, "0")}:00.`,
      evidence: `${peak.sessions} جلسة و${peak.minutes} دقيقة لعب بدأت في هذه الساعة خلال الفترة (${analytics.playstation.sessions} جلسة إجمالًا).`,
      explanation: "تركيز الطلب في ساعات محددة قد يترك زبائن بدون جهاز في الذروة وأجهزة فارغة في غيرها.",
      recommendation: "ضع موظفًا إضافيًا أو عرضًا خاصًا في الذروة، وعروضًا في الساعات الهادئة.",
      expectedImpact: null
    });
  }
  if (analytics.playstation.consoles.length >= 2) {
    const sorted = [...analytics.playstation.consoles].sort((a, b) => a.minutes - b.minutes);
    const lowest = sorted[0];
    const average = analytics.playstation.consoles.reduce((sum, row) => sum + row.minutes, 0) / analytics.playstation.consoles.length;
    if (average > 0 && lowest.minutes < average * 0.5) {
      out.push({
        id: `console:${lowest.id}`,
        area: "operational",
        severity: "low",
        confidence: "moderate",
        finding: `«${lowest.label}» أقل استخدامًا من بقية الأجهزة.`,
        evidence: `${lowest.minutes} دقيقة لعب مقابل متوسط ${Math.round(average)} دقيقة للأجهزة الأخرى (${lowest.sessions} جلسة، إيراد ${fmt(lowest.revenueMinor)}).`,
        explanation: "الجهاز قليل الاستخدام يمثل طاقة غير مستغلة.",
        recommendation: "تحقق من حالته وأعرضه في الحجوزات أو ضع عليه عرضًا في الساعات الهادئة.",
        expectedImpact: null
      });
    }
  }
  if (days >= 7) {
    const activeDays = analytics.series.filter((day) => day.revenueMinor > 0 || day.cogsMinor > 0 || day.operatingExpensesMinor > 0);
    if (activeDays.length >= 3) {
      const average = activeDays.reduce((sum, day) => sum + day.revenueMinor, 0) / activeDays.length;
      const lowDays = analytics.series.filter((day) => average > 0 && day.revenueMinor < average * 0.5);
      if (lowDays.length > 0) {
        const example = lowDays.sort((a, b) => a.revenueMinor - b.revenueMinor)[0];
        out.push({
          id: "low_days",
          area: "operational",
          severity: "low",
          confidence: "limited",
          finding: `${lowDays.length} يوم بإيراد أقل من نصف المتوسط.`,
          evidence: `متوسط الأيام النشطة ${fmt(Math.round(average))}، وأقل يوم ${example.date} بإيراد ${fmt(example.revenueMinor)}.`,
          explanation: "الأيام الهادئة تخفض ربح الفترة كاملة.",
          recommendation: "راجع الحجوزات والفعاليات في تلك الأيام وفكّر بعروض محددة لها.",
          expectedImpact: null
        });
      }
    }
  }
  const order2 = { high: 0, medium: 1, low: 2 };
  return out.sort((a, b) => order2[a.severity] - order2[b.severity]).slice(0, 14);
}
var EXPENSE_SELECT = `SELECT e.id, e.title, e.amount_minor, e.category, e.expense_date,
       e.payment_method, e.description, e.attachment_key, e.attachment_name,
       e.attachment_type, e.recorded_by, s.full_name AS recorded_by_name,
       e.created_at, e.updated_at, e.deleted_at
  FROM finance_expenses e
  LEFT JOIN staff s ON s.id = e.recorded_by`;
var expenseView = (row) => ({
  id: row.id,
  title: row.title,
  amountMinor: row.amount_minor,
  category: row.category,
  expenseDate: row.expense_date,
  paymentMethod: row.payment_method,
  description: row.description,
  hasAttachment: Boolean(row.attachment_key),
  attachmentName: row.attachment_name,
  attachmentType: row.attachment_type,
  recordedBy: row.recorded_by_name ?? "",
  recordedById: row.recorded_by,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
  deletedAt: row.deleted_at
});
async function loadExpenses(db, filters) {
  const where = [];
  const binds = [];
  if (!filters.includeDeleted)
    where.push("e.deleted_at IS NULL");
  if (filters.from) {
    where.push("e.expense_date >= ?");
    binds.push(filters.from);
  }
  if (filters.to) {
    where.push("e.expense_date <= ?");
    binds.push(filters.to);
  }
  if (filters.category) {
    where.push("e.category = ?");
    binds.push(filters.category);
  }
  const rows2 = await db.prepare(`${EXPENSE_SELECT}
       ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
       ORDER BY e.expense_date DESC, e.created_at DESC
       LIMIT 1000`).bind(...binds).all();
  return (rows2.results ?? []).map(expenseView);
}
var MANUAL_SELECT = `SELECT m.id, m.entry_date, m.description, m.activity,
       m.paid_minor, m.received_minor, m.recorded_by, s.full_name AS recorded_by_name,
       m.created_at, m.deleted_at
  FROM finance_manual_entries m
  LEFT JOIN staff s ON s.id = m.recorded_by`;
var manualView = (row) => ({
  id: row.id,
  entryDate: row.entry_date,
  description: row.description,
  activity: row.activity === "devices" ? "devices" : "cafe",
  paidMinor: row.paid_minor,
  receivedMinor: row.received_minor,
  remainingMinor: Math.max(0, row.paid_minor - row.received_minor),
  recordedBy: row.recorded_by_name ?? "",
  createdAt: row.created_at
});
async function loadManualEntries(db, filters) {
  const where = ["m.deleted_at IS NULL"];
  const binds = [];
  if (filters.from) {
    where.push("m.entry_date >= ?");
    binds.push(filters.from);
  }
  if (filters.to) {
    where.push("m.entry_date <= ?");
    binds.push(filters.to);
  }
  const rows2 = await db.prepare(`${MANUAL_SELECT}
       WHERE ${where.join(" AND ")}
       ORDER BY m.entry_date DESC, m.created_at DESC
       LIMIT 500`).bind(...binds).all();
  return (rows2.results ?? []).map(manualView);
}
var RECEIPT_TYPES = new Set(["image/png", "image/jpeg", "image/webp", "application/pdf"]);
var RECEIPT_MAX = 1500000;
function registerFinance(app) {
  const expenseUploadLimit = bodyLimit({
    maxSize: RECEIPT_MAX + 64 * 1024,
    onError: (c) => fail(c, 413, "file_size", "Keep the attachment under 1.5 MB.")
  });
  app.get("/api/finance/dashboard", async (c) => {
    if (!canManage(c.get("staff")))
      return fail(c, 403, "role", "Only an admin can read financial data.");
    const settings = await getSettings(c.env.DB);
    if (!settings)
      return fail(c, 503, "settings", "Settings are missing.");
    const resolved = resolveFinanceRange(settings, c.req.query("preset"), c.req.query("from"), c.req.query("to"));
    if (!resolved.ok)
      return fail(c, 400, "range", resolved.message);
    const { range } = resolved;
    const [current, previous] = await Promise.all([
      computePeriod(c.env.DB, range.from, range.to, range.startIso, range.endIso),
      computePeriod(c.env.DB, range.previous.from, range.previous.to, range.previous.startIso, range.previous.endIso)
    ]);
    const series = await computeDailySeries(c.env.DB, range);
    const [analytics, manualRows, periodPurchases] = await Promise.all([
      loadAnalytics(c.env.DB, settings, range, current, series),
      loadManualEntries(c.env.DB, { from: range.from, to: range.to }),
      listPurchases(c.env.DB, { from: range.from, to: range.to, includeVoided: false, limit: 2000 })
    ]);
    const recommendations = buildRecommendations(settings, analytics, current, previous);
    const purchasedMap = new Map;
    for (const purchase of periodPurchases) {
      const entry = purchasedMap.get(purchase.productId) ?? {
        productId: purchase.productId,
        productName: purchase.productName,
        units: 0,
        totalCostMinor: 0,
        purchasesCount: 0,
        lastPurchaseDate: purchase.purchaseDate
      };
      entry.units += purchase.totalUnits;
      entry.totalCostMinor += purchase.totalCostMinor;
      entry.purchasesCount += 1;
      if (purchase.purchaseDate > entry.lastPurchaseDate)
        entry.lastPurchaseDate = purchase.purchaseDate;
      purchasedMap.set(purchase.productId, entry);
    }
    return c.json({
      cafeName: settings.cafe_name,
      today: localDate(settings),
      timezone: settings.timezone,
      generatedAt: new Date().toISOString(),
      currency: { symbol: settings.currency_symbol, decimals: settings.currency_decimals },
      range: {
        from: range.from,
        to: range.to,
        days: range.days,
        preset: range.preset,
        previousFrom: range.previous.from,
        previousTo: range.previous.to
      },
      current,
      previous,
      series,
      inventory: analytics.inventory.summary,
      topProducts: [...analytics.productSales].sort((a, b) => b.profitMinor - a.profitMinor).slice(0, 5),
      bottomProducts: [...analytics.productSales].filter((row) => row.qty > 0).sort((a, b) => a.profitMinor - b.profitMinor).slice(0, 5),
      alerts: buildAlerts(analytics, current),
      recommendations,
      manual: {
        paidMinor: current.manualPaidMinor,
        receivedMinor: current.manualReceivedMinor,
        remainingMinor: current.manualUnpaidMinor,
        entries: manualRows
      },
      purchasedItems: Array.from(purchasedMap.values()).sort((a, b) => b.totalCostMinor - a.totalCostMinor)
    });
  });
  app.get("/api/finance/pnl", async (c) => {
    if (!canManage(c.get("staff")))
      return fail(c, 403, "role", "Only an admin can read the profit and loss report.");
    const settings = await getSettings(c.env.DB);
    if (!settings)
      return fail(c, 503, "settings", "Settings are missing.");
    const resolved = resolveFinanceRange(settings, c.req.query("preset"), c.req.query("from"), c.req.query("to"));
    if (!resolved.ok)
      return fail(c, 400, "range", resolved.message);
    const { range } = resolved;
    const activity = c.req.query("activity");
    const filter = activity === "playstation" || activity === "cafe" ? activity : "all";
    const metrics = await computePeriod(c.env.DB, range.from, range.to, range.startIso, range.endIso);
    const revenue = filter === "playstation" ? metrics.sessionRevenueMinor + metrics.manualDevicesPaidMinor : filter === "cafe" ? metrics.orderRevenueMinor + metrics.manualCafePaidMinor : metrics.revenueMinor;
    const cogs = filter === "playstation" ? metrics.sessionCogsMinor : filter === "cafe" ? metrics.cafeCogsMinor : metrics.cogsMinor;
    const gross = revenue - cogs;
    const playstationRevenue = metrics.sessionRevenueMinor + metrics.manualDevicesPaidMinor;
    const playstationCogs = metrics.sessionCogsMinor;
    const playstationProfit = playstationRevenue - playstationCogs;
    const cafeRevenue = metrics.orderRevenueMinor + metrics.manualCafePaidMinor;
    const cafeCogs = metrics.cafeCogsMinor;
    const cafeProfit = cafeRevenue - cafeCogs;
    return c.json({
      cafeName: settings.cafe_name,
      generatedAt: new Date().toISOString(),
      timezone: settings.timezone,
      currency: { symbol: settings.currency_symbol, decimals: settings.currency_decimals },
      range: { from: range.from, to: range.to, days: range.days, preset: range.preset },
      activity: filter,
      totals: {
        revenueMinor: revenue,
        cogsMinor: cogs,
        grossProfitMinor: gross,
        grossMarginBp: revenue > 0 ? Math.round(gross * 1e4 / revenue) : null,
        operatingExpensesMinor: metrics.operatingExpensesMinor,
        netProfitMinor: filter === "all" ? gross - metrics.operatingExpensesMinor : null,
        netMarginBp: filter === "all" && revenue > 0 ? Math.round((gross - metrics.operatingExpensesMinor) * 1e4 / revenue) : null,
        playTimeRevenueMinor: metrics.playTimeRevenueMinor,
        cafeItemsRevenueMinor: metrics.cafeItemsRevenueMinor,
        adjustmentsMinor: metrics.adjustmentsMinor,
        sessionCogsMinor: metrics.sessionCogsMinor,
        cafeCogsMinor: metrics.cafeCogsMinor,
        inventoryPurchasesMinor: metrics.inventoryPurchasesMinor,
        inventoryPurchaseExpensesMinor: metrics.inventoryPurchaseExpensesMinor,
        refundsMinor: metrics.refundsMinor,
        manualPaidMinor: metrics.manualPaidMinor,
        manualReceivedMinor: metrics.manualReceivedMinor
      },
      breakdown: {
        playstation: {
          revenueMinor: playstationRevenue,
          playTimeMinor: metrics.playTimeRevenueMinor,
          cafeItemsMinor: Math.max(0, playstationRevenue - metrics.playTimeRevenueMinor),
          cogsMinor: playstationCogs,
          grossProfitMinor: playstationProfit
        },
        cafe: {
          revenueMinor: cafeRevenue,
          cogsMinor: cafeCogs,
          grossProfitMinor: cafeProfit
        },
        total: {
          revenueMinor: playstationRevenue + cafeRevenue,
          cogsMinor: playstationCogs + cafeCogs,
          grossProfitMinor: playstationProfit + cafeProfit
        }
      },
      operatingExpenses: metrics.expensesByCategory.filter((entry) => entry.category !== "inventory_purchase"),
      inventoryPurchaseExpensesMinor: metrics.inventoryPurchaseExpensesMinor
    });
  });
  app.get("/api/finance/analytics", async (c) => {
    if (!canManage(c.get("staff")))
      return fail(c, 403, "role", "Only an admin can read analytics.");
    const settings = await getSettings(c.env.DB);
    if (!settings)
      return fail(c, 503, "settings", "Settings are missing.");
    const resolved = resolveFinanceRange(settings, c.req.query("preset"), c.req.query("from"), c.req.query("to"));
    if (!resolved.ok)
      return fail(c, 400, "range", resolved.message);
    const { range } = resolved;
    const [current, previous] = await Promise.all([
      computePeriod(c.env.DB, range.from, range.to, range.startIso, range.endIso),
      computePeriod(c.env.DB, range.previous.from, range.previous.to, range.previous.startIso, range.previous.endIso)
    ]);
    const series = await computeDailySeries(c.env.DB, range);
    const analytics = await loadAnalytics(c.env.DB, settings, range, current, series);
    const categoryFilter = (c.req.query("category") ?? "").trim();
    const productFilter = (c.req.query("product") ?? "").trim();
    let productSales = analytics.productSales;
    if (categoryFilter)
      productSales = productSales.filter((row) => row.category === categoryFilter);
    if (productFilter)
      productSales = productSales.filter((row) => row.productId === productFilter);
    return c.json({
      cafeName: settings.cafe_name,
      today: analytics.today,
      timezone: settings.timezone,
      generatedAt: new Date().toISOString(),
      currency: { symbol: settings.currency_symbol, decimals: settings.currency_decimals },
      range: {
        from: range.from,
        to: range.to,
        days: range.days,
        preset: range.preset,
        previousFrom: range.previous.from,
        previousTo: range.previous.to
      },
      current,
      previous,
      series,
      productSales,
      categories: analytics.categories,
      monthly: analytics.monthly,
      salesByHour: analytics.salesByHour,
      shifts: analytics.shifts,
      activity: analytics.activity,
      inventory: analytics.inventory,
      playstation: analytics.playstation,
      alerts: buildAlerts(analytics, current),
      recommendations: buildRecommendations(settings, analytics, current, previous)
    });
  });
  app.get("/api/finance/recommendations", async (c) => {
    if (!canManage(c.get("staff")))
      return fail(c, 403, "role", "Only an admin can read recommendations.");
    const settings = await getSettings(c.env.DB);
    if (!settings)
      return fail(c, 503, "settings", "Settings are missing.");
    const resolved = resolveFinanceRange(settings, c.req.query("preset"), c.req.query("from"), c.req.query("to"));
    if (!resolved.ok)
      return fail(c, 400, "range", resolved.message);
    const { range } = resolved;
    const [current, previous] = await Promise.all([
      computePeriod(c.env.DB, range.from, range.to, range.startIso, range.endIso),
      computePeriod(c.env.DB, range.previous.from, range.previous.to, range.previous.startIso, range.previous.endIso)
    ]);
    const series = await computeDailySeries(c.env.DB, range);
    const analytics = await loadAnalytics(c.env.DB, settings, range, current, series);
    return c.json({
      generatedAt: new Date().toISOString(),
      range: { from: range.from, to: range.to, days: range.days },
      recommendations: buildRecommendations(settings, analytics, current, previous),
      alerts: buildAlerts(analytics, current)
    });
  });
  app.get("/api/finance/reports", async (c) => {
    if (!canManage(c.get("staff")))
      return fail(c, 403, "role", "Only an admin can read financial reports.");
    const settings = await getSettings(c.env.DB);
    if (!settings)
      return fail(c, 503, "settings", "Settings are missing.");
    const kind = (c.req.query("kind") ?? "daily").trim();
    const resolved = resolveFinanceRange(settings, c.req.query("preset") ?? (kind === "daily" ? "today" : "month"), c.req.query("from"), c.req.query("to"));
    if (!resolved.ok)
      return fail(c, 400, "range", resolved.message);
    const { range } = resolved;
    const base = {
      cafeName: settings.cafe_name,
      kind,
      generatedAt: new Date().toISOString(),
      timezone: settings.timezone,
      currency: { symbol: settings.currency_symbol, decimals: settings.currency_decimals },
      range: { from: range.from, to: range.to, days: range.days, preset: range.preset }
    };
    const [current, previous] = await Promise.all([
      computePeriod(c.env.DB, range.from, range.to, range.startIso, range.endIso),
      computePeriod(c.env.DB, range.previous.from, range.previous.to, range.previous.startIso, range.previous.endIso)
    ]);
    const series = await computeDailySeries(c.env.DB, range);
    if (kind === "daily")
      return c.json({ ...base, monthly: false, rows: series, totals: current });
    if (kind === "monthly") {
      const map = new Map;
      for (const day of series) {
        const month = day.date.slice(0, 7);
        const entry = map.get(month) ?? {
          month,
          revenueMinor: 0,
          cogsMinor: 0,
          grossProfitMinor: 0,
          operatingExpensesMinor: 0,
          netProfitMinor: 0,
          inventoryPurchasesMinor: 0
        };
        entry.revenueMinor += day.revenueMinor;
        entry.cogsMinor += day.cogsMinor;
        entry.grossProfitMinor += day.grossProfitMinor;
        entry.operatingExpensesMinor += day.operatingExpensesMinor;
        entry.netProfitMinor += day.netProfitMinor;
        entry.inventoryPurchasesMinor += day.inventoryPurchasesMinor;
        map.set(month, entry);
      }
      return c.json({ ...base, monthly: true, rows: Array.from(map.values()), totals: current });
    }
    if (kind === "pnl") {
      return c.json({
        ...base,
        activity: "all",
        totals: current,
        previous,
        breakdown: {
          playstation: {
            revenueMinor: current.sessionRevenueMinor + current.manualDevicesPaidMinor,
            playTimeMinor: current.playTimeRevenueMinor,
            cafeItemsMinor: Math.max(0, current.sessionRevenueMinor - current.playTimeRevenueMinor),
            cogsMinor: current.sessionCogsMinor,
            grossProfitMinor: current.sessionRevenueMinor + current.manualDevicesPaidMinor - current.sessionCogsMinor
          },
          cafe: {
            revenueMinor: current.orderRevenueMinor + current.manualCafePaidMinor,
            cogsMinor: current.cafeCogsMinor,
            grossProfitMinor: current.orderRevenueMinor + current.manualCafePaidMinor - current.cafeCogsMinor
          },
          total: {
            revenueMinor: current.revenueMinor,
            cogsMinor: current.sessionCogsMinor + current.cafeCogsMinor,
            grossProfitMinor: current.grossProfitMinor
          }
        },
        operatingExpenses: current.expensesByCategory.filter((entry) => entry.category !== "inventory_purchase"),
        inventoryPurchaseExpensesMinor: current.inventoryPurchaseExpensesMinor
      });
    }
    if (kind === "products") {
      const items = await loadInventoryItems(c.env.DB, range);
      const analytics = await loadAnalytics(c.env.DB, settings, range, current, series);
      return c.json({ ...base, items, productSales: analytics.productSales, totals: current });
    }
    if (kind === "inventory") {
      const items = (await loadInventoryItems(c.env.DB, range)).filter((item) => item.trackStock);
      const valueMinor = items.reduce((sum, item) => sum + item.inventoryValueMinor, 0);
      return c.json({ ...base, items, totals: { inventoryValueMinor: valueMinor, trackedItems: items.length } });
    }
    if (kind === "purchases") {
      const purchases = await listPurchases(c.env.DB, {
        from: range.from,
        to: range.to,
        includeVoided: true,
        limit: 2000
      });
      return c.json({
        ...base,
        purchases,
        totals: {
          count: purchases.filter((entry) => !entry.voidedAt).length,
          totalUnits: purchases.filter((entry) => !entry.voidedAt).reduce((sum, entry) => sum + entry.totalUnits, 0),
          totalCostMinor: purchases.filter((entry) => !entry.voidedAt).reduce((sum, entry) => sum + entry.totalCostMinor, 0)
        }
      });
    }
    if (kind === "expenses") {
      const expenses = await loadExpenses(c.env.DB, { from: range.from, to: range.to });
      return c.json({
        ...base,
        expenses,
        totals: {
          count: expenses.length,
          totalMinor: expenses.reduce((sum, entry) => sum + entry.amountMinor, 0),
          byCategory: current.expensesByCategory
        }
      });
    }
    if (kind === "sales" || kind === "ps") {
      const analytics = await loadAnalytics(c.env.DB, settings, range, current, series);
      return c.json({
        ...base,
        totals: current,
        series,
        productSales: analytics.productSales,
        categories: analytics.categories,
        salesByHour: analytics.salesByHour,
        shifts: analytics.shifts,
        activity: analytics.activity,
        playstation: analytics.playstation,
        inventory: analytics.inventory,
        previous
      });
    }
    return fail(c, 400, "kind", "Unknown report kind.");
  });
  app.get("/api/finance/manual-entries", async (c) => {
    if (!canManage(c.get("staff")))
      return fail(c, 403, "role", "Only an admin can read manual entries.");
    const settings = await getSettings(c.env.DB);
    if (!settings)
      return fail(c, 503, "settings", "Settings are missing.");
    const resolved = resolveFinanceRange(settings, c.req.query("preset"), c.req.query("from"), c.req.query("to"));
    if (!resolved.ok)
      return fail(c, 400, "range", resolved.message);
    const { range } = resolved;
    const entries = await loadManualEntries(c.env.DB, { from: range.from, to: range.to });
    return c.json({
      entries,
      totals: {
        paidMinor: entries.reduce((sum, entry) => sum + entry.paidMinor, 0),
        receivedMinor: entries.reduce((sum, entry) => sum + entry.receivedMinor, 0),
        remainingMinor: entries.reduce((sum, entry) => sum + entry.remainingMinor, 0)
      },
      range: { from: range.from, to: range.to },
      currency: { symbol: settings.currency_symbol, decimals: settings.currency_decimals }
    });
  });
  app.post("/api/finance/manual-entries", async (c) => {
    const staff = c.get("staff");
    if (!canManage(staff))
      return fail(c, 403, "role", "Only an admin can add manual entries.");
    const body = await c.req.json().catch(() => null);
    if (!body)
      return fail(c, 400, "body", "Send the entry details.");
    const entryDate = typeof body.entryDate === "string" ? body.entryDate.trim() : "";
    const description = typeof body.description === "string" ? body.description.trim() : "";
    const activity = body.activity === "devices" ? "devices" : body.activity === "cafe" ? "cafe" : "";
    const paidMinor = Number(body.paidMinor);
    const receivedMinor = Number(body.receivedMinor ?? 0);
    if (!isDate(entryDate))
      return fail(c, 400, "date", "Use YYYY-MM-DD for the entry date.");
    if (description.length < 1 || description.length > 120)
      return fail(c, 400, "title", "Enter a short description.");
    if (!activity)
      return fail(c, 400, "category", "Pick the activity: café or devices.");
    if (!Number.isInteger(paidMinor) || paidMinor <= 0 || paidMinor > 1e9)
      return fail(c, 400, "amount", "Enter a valid paid value.");
    if (!Number.isInteger(receivedMinor) || receivedMinor < 0 || receivedMinor > 1e9)
      return fail(c, 400, "amount", "Enter a valid received amount.");
    const id = crypto.randomUUID();
    const now = nowIso();
    await c.env.DB.prepare(`INSERT INTO finance_manual_entries
         (id, entry_date, description, activity, paid_minor, received_minor, recorded_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).bind(id, entryDate, description, activity, paidMinor, receivedMinor, staff.id, now).run();
    await audit(c, "finance.manual_create", "finance_manual_entries", id, null, {
      entryDate,
      description,
      activity,
      paidMinor,
      receivedMinor,
      recordedBy: staff.full_name
    });
    const row = await c.env.DB.prepare(`${MANUAL_SELECT} WHERE m.id = ?`).bind(id).first();
    return c.json({ entry: row ? manualView(row) : null }, 201);
  });
  app.delete("/api/finance/manual-entries/:id", async (c) => {
    const staff = c.get("staff");
    if (staff.role !== "superadmin")
      return fail(c, 403, "role", "Only the owner can delete a manual entry.");
    const id = c.req.param("id");
    const before = await c.env.DB.prepare(`${MANUAL_SELECT} WHERE m.id = ?`).bind(id).first();
    if (!before || before.deleted_at)
      return fail(c, 404, "not_found", "Entry not found.");
    const now = nowIso();
    await c.env.DB.prepare("UPDATE finance_manual_entries SET deleted_at = ?, deleted_by = ? WHERE id = ?").bind(now, staff.id, id).run();
    await audit(c, "finance.manual_delete", "finance_manual_entries", id, manualView(before), {
      deleted: true
    });
    return c.json({ removed: true });
  });
  app.get("/api/finance/expenses", async (c) => {
    if (!canManage(c.get("staff")))
      return fail(c, 403, "role", "Only an admin can read expenses.");
    const settings = await getSettings(c.env.DB);
    if (!settings)
      return fail(c, 503, "settings", "Settings are missing.");
    let bounds;
    if (c.req.query("preset")) {
      const resolved = resolveFinanceRange(settings, c.req.query("preset"), c.req.query("from"), c.req.query("to"));
      if (!resolved.ok)
        return fail(c, 400, "range", resolved.message);
      bounds = { from: resolved.range.from, to: resolved.range.to };
    } else {
      const plain = resolveDateBounds(settings, c.req.query("from"), c.req.query("to"), 30);
      if (!plain.ok)
        return fail(c, 400, "range", plain.message);
      bounds = { from: plain.from, to: plain.to };
    }
    const category = (c.req.query("category") ?? "").trim();
    if (category && !isExpenseCategory(category))
      return fail(c, 400, "category", "Pick a valid expense category.");
    const expenses = await loadExpenses(c.env.DB, {
      from: bounds.from,
      to: bounds.to,
      category: category || undefined
    });
    const byCategory = new Map;
    for (const entry of expenses) {
      const row = byCategory.get(entry.category) ?? { category: entry.category, amountMinor: 0, count: 0 };
      row.amountMinor += entry.amountMinor;
      row.count += 1;
      byCategory.set(entry.category, row);
    }
    return c.json({
      expenses,
      today: localDate(settings),
      range: { from: bounds.from, to: bounds.to },
      totals: {
        count: expenses.length,
        totalMinor: expenses.reduce((sum, entry) => sum + entry.amountMinor, 0),
        byCategory: Array.from(byCategory.values()).sort((a, b) => b.amountMinor - a.amountMinor)
      },
      categories: EXPENSE_CATEGORIES,
      currency: { symbol: settings.currency_symbol, decimals: settings.currency_decimals },
      canDelete: c.get("staff").role === "superadmin"
    });
  });
  app.post("/api/finance/expenses", async (c) => {
    const staff = c.get("staff");
    if (!canManage(staff))
      return fail(c, 403, "role", "Only an admin can record expenses.");
    const body = await c.req.json().catch(() => null);
    const parsed2 = parseExpenseBody(body, null);
    if (!parsed2.ok)
      return fail(c, parsed2.status ?? 400, parsed2.code, parsed2.message);
    const id = crypto.randomUUID();
    const now = nowIso();
    await c.env.DB.prepare(`INSERT INTO finance_expenses
         (id, title, amount_minor, category, expense_date, payment_method, description,
          recorded_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).bind(id, parsed2.value.title, parsed2.value.amountMinor, parsed2.value.category, parsed2.value.expenseDate, parsed2.value.paymentMethod, parsed2.value.description, staff.id, now, now).run();
    await audit(c, "expense.create", "finance_expenses", id, null, {
      ...parsed2.value,
      recordedBy: staff.full_name
    });
    const row = await c.env.DB.prepare(`${EXPENSE_SELECT} WHERE e.id = ?`).bind(id).first();
    return c.json({ expense: row ? expenseView(row) : null }, 201);
  });
  app.patch("/api/finance/expenses/:id", async (c) => {
    const staff = c.get("staff");
    if (!canManage(staff))
      return fail(c, 403, "role", "Only an admin can edit expenses.");
    const id = c.req.param("id");
    const before = await c.env.DB.prepare(`${EXPENSE_SELECT} WHERE e.id = ?`).bind(id).first();
    if (!before || before.deleted_at)
      return fail(c, 404, "expense", "Expense not found.");
    const body = await c.req.json().catch(() => null);
    if (!body)
      return fail(c, 400, "body", "Send the changes.");
    const parsed2 = parseExpenseBody({
      title: body.title ?? before.title,
      amountMinor: body.amountMinor ?? before.amount_minor,
      category: body.category ?? before.category,
      expenseDate: body.expenseDate ?? before.expense_date,
      paymentMethod: body.paymentMethod ?? before.payment_method,
      description: body.description === undefined ? before.description : body.description
    }, null);
    if (!parsed2.ok)
      return fail(c, parsed2.status ?? 400, parsed2.code, parsed2.message);
    const now = nowIso();
    await c.env.DB.prepare(`UPDATE finance_expenses
          SET title = ?, amount_minor = ?, category = ?, expense_date = ?,
              payment_method = ?, description = ?, updated_at = ?
        WHERE id = ? AND deleted_at IS NULL`).bind(parsed2.value.title, parsed2.value.amountMinor, parsed2.value.category, parsed2.value.expenseDate, parsed2.value.paymentMethod, parsed2.value.description, now, id).run();
    await audit(c, "expense.update", "finance_expenses", id, expenseView(before), parsed2.value);
    const row = await c.env.DB.prepare(`${EXPENSE_SELECT} WHERE e.id = ?`).bind(id).first();
    return c.json({ expense: row ? expenseView(row) : null });
  });
  app.delete("/api/finance/expenses/:id", async (c) => {
    const staff = c.get("staff");
    if (staff.role !== "superadmin")
      return fail(c, 403, "role", "Only the owner can delete an expense.");
    const id = c.req.param("id");
    const before = await c.env.DB.prepare(`${EXPENSE_SELECT} WHERE e.id = ?`).bind(id).first();
    if (!before || before.deleted_at)
      return fail(c, 404, "expense", "Expense not found.");
    const body = await c.req.json().catch(() => null);
    const reason = typeof body?.reason === "string" && body.reason.trim() ? body.reason.trim().slice(0, 200) : null;
    const now = nowIso();
    await c.env.DB.prepare("UPDATE finance_expenses SET deleted_at = ?, deleted_by = ?, updated_at = ? WHERE id = ?").bind(now, staff.id, now, id).run();
    await audit(c, "expense.delete", "finance_expenses", id, expenseView(before), {
      deleted: true,
      reason
    });
    return c.json({ removed: true });
  });
  app.post("/api/finance/expenses/:id/receipt", expenseUploadLimit, async (c) => {
    const staff = c.get("staff");
    if (!canManage(staff))
      return fail(c, 403, "role", "Only an admin can attach receipts.");
    if (!c.env.FILES)
      return fail(c, 503, "files", "File storage is not configured.");
    const id = c.req.param("id");
    const expense = await c.env.DB.prepare("SELECT id, attachment_key, deleted_at FROM finance_expenses WHERE id = ?").bind(id).first();
    if (!expense || expense.deleted_at)
      return fail(c, 404, "expense", "Expense not found.");
    let form;
    try {
      form = await c.req.formData();
    } catch {
      return fail(c, 400, "file", "Send the attachment as form data.");
    }
    const file = form.get("file");
    if (!(file instanceof File))
      return fail(c, 400, "file", "Pick a file.");
    if (!RECEIPT_TYPES.has(file.type))
      return fail(c, 400, "file_type", "Pick a PNG, JPEG, WebP or PDF file.");
    if (file.size > RECEIPT_MAX)
      return fail(c, 413, "file_size", "Keep the attachment under 1.5 MB.");
    const key = `finance/expenses/${id}/${crypto.randomUUID()}`;
    await c.env.FILES.put(key, await file.arrayBuffer(), {
      httpMetadata: { contentType: file.type, cacheControl: "private, max-age=300" }
    });
    if (expense.attachment_key)
      await c.env.FILES.delete(expense.attachment_key);
    const now = nowIso();
    await c.env.DB.prepare(`UPDATE finance_expenses
          SET attachment_key = ?, attachment_name = ?, attachment_type = ?, updated_at = ?
        WHERE id = ?`).bind(key, file.name.slice(0, 160), file.type, now, id).run();
    await audit(c, "expense.receipt", "finance_expenses", id, { key: expense.attachment_key }, { key, name: file.name, size: file.size });
    return c.json({ hasAttachment: true, attachmentName: file.name.slice(0, 160), attachmentType: file.type });
  });
  app.get("/api/finance/expenses/:id/receipt", async (c) => {
    if (!canManage(c.get("staff")))
      return fail(c, 403, "role", "Only an admin can read expense receipts.");
    if (!c.env.FILES)
      return fail(c, 503, "files", "File storage is not configured.");
    const id = c.req.param("id");
    const expense = await c.env.DB.prepare("SELECT attachment_key, attachment_type, attachment_name FROM finance_expenses WHERE id = ?").bind(id).first();
    if (!expense?.attachment_key)
      return fail(c, 404, "file", "This expense has no attachment.");
    const object = await c.env.FILES.get(expense.attachment_key);
    if (!object)
      return fail(c, 404, "file", "The attachment file is missing.");
    return new Response(object.body, {
      headers: {
        "Content-Type": expense.attachment_type || "application/octet-stream",
        "Content-Disposition": `inline; filename="${encodeURIComponent(expense.attachment_name || "receipt")}"`,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff"
      }
    });
  });
  app.delete("/api/finance/expenses/:id/receipt", async (c) => {
    const staff = c.get("staff");
    if (!canManage(staff))
      return fail(c, 403, "role", "Only an admin can remove receipts.");
    const id = c.req.param("id");
    const expense = await c.env.DB.prepare("SELECT attachment_key FROM finance_expenses WHERE id = ? AND deleted_at IS NULL").bind(id).first();
    if (!expense)
      return fail(c, 404, "expense", "Expense not found.");
    if (expense.attachment_key && c.env.FILES)
      await c.env.FILES.delete(expense.attachment_key);
    await c.env.DB.prepare(`UPDATE finance_expenses
          SET attachment_key = NULL, attachment_name = NULL, attachment_type = NULL, updated_at = ?
        WHERE id = ?`).bind(nowIso(), id).run();
    await audit(c, "expense.receipt_remove", "finance_expenses", id, { key: expense.attachment_key }, null);
    return c.json({ hasAttachment: false });
  });
}
function parseExpenseBody(body, _current) {
  if (!body)
    return { ok: false, code: "body", message: "Send the expense details." };
  const title = typeof body.title === "string" ? body.title.trim() : "";
  const amountMinor = Number(body.amountMinor);
  const category = body.category;
  const expenseDate = typeof body.expenseDate === "string" ? body.expenseDate.trim() : "";
  const paymentMethod = body.paymentMethod;
  const description = typeof body.description === "string" && body.description.trim() ? body.description.trim().slice(0, 500) : null;
  if (title.length < 1 || title.length > 120)
    return { ok: false, code: "title", message: "Enter the expense title." };
  if (!Number.isInteger(amountMinor) || amountMinor <= 0 || amountMinor > 1e9)
    return { ok: false, code: "amount", message: "Enter a valid expense amount." };
  if (!isExpenseCategory(category))
    return { ok: false, code: "category", message: "Pick a valid expense category." };
  if (!isDate(expenseDate))
    return { ok: false, code: "date", message: "Use YYYY-MM-DD for the expense date." };
  if (!isPaymentMethod(paymentMethod))
    return { ok: false, code: "method", message: "Pick a payment method." };
  return {
    ok: true,
    value: { title, amountMinor, category, expenseDate, paymentMethod, description }
  };
}

// src/worker/device.ts
var COOKIE2 = "respawn_device";
var SECRET_NAME = "device_cookie";
var MAX_AGE = 2 * 365 * 24 * 60 * 60;
var encoder = new TextEncoder;
var keyCache = new WeakMap;
function base64url(bytes) {
  let binary = "";
  for (const byte of bytes)
    binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
async function hmacKey(db) {
  const cached = keyCache.get(db);
  if (cached)
    return cached;
  const pending = (async () => {
    const read = () => db.prepare("SELECT value FROM app_secrets WHERE name = ?").bind(SECRET_NAME).first();
    let value = (await read())?.value;
    if (!value) {
      value = base64url(crypto.getRandomValues(new Uint8Array(32)));
      await db.prepare("INSERT OR IGNORE INTO app_secrets (name, value, created_at) VALUES (?, ?, ?)").bind(SECRET_NAME, value, new Date().toISOString()).run();
      value = (await read())?.value ?? value;
    }
    return crypto.subtle.importKey("raw", encoder.encode(value), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  })();
  keyCache.set(db, pending);
  return pending;
}
async function sign(db, id) {
  const key = await hmacKey(db);
  const signature = await crypto.subtle.sign("HMAC", key, encoder.encode(`device:${id}`));
  return base64url(new Uint8Array(signature));
}
function sameText(a, b) {
  if (a.length !== b.length)
    return false;
  let diff = 0;
  for (let i = 0;i < a.length; i += 1)
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
function isSecure(request) {
  if (new URL(request.url).protocol === "https:")
    return true;
  const forwarded = request.headers.get("X-Forwarded-Proto")?.split(",")[0]?.trim().toLowerCase();
  if (forwarded === "https")
    return true;
  return /"scheme"\s*:\s*"https"/.test(request.headers.get("CF-Visitor") || "");
}
function deviceCookie(id, signature, request) {
  const secure = isSecure(request);
  return [
    `${COOKIE2}=${id}.${signature}`,
    "Path=/",
    "HttpOnly",
    secure ? "SameSite=None; Secure" : "SameSite=Lax",
    `Max-Age=${MAX_AGE}`
  ].join("; ");
}
async function deviceIdFrom(c) {
  const raw2 = readCookie(c.req.raw, COOKIE2);
  if (!raw2)
    return null;
  const [id, signature] = raw2.split(".");
  if (!id || !signature)
    return null;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(id))
    return null;
  return sameText(signature, await sign(c.env.DB, id)) ? id : null;
}
async function ensureDeviceId(c) {
  const existing = await deviceIdFrom(c);
  if (existing)
    return existing;
  const id = crypto.randomUUID();
  c.header("Set-Cookie", deviceCookie(id, await sign(c.env.DB, id), c.req.raw), { append: true });
  return id;
}

// src/worker/app.ts
function cookieFor(c, token) {
  c.header("Set-Cookie", sessionCookie(token, c.req.raw), { append: true });
}
async function startSession(c, staffId, deviceId) {
  const token = newToken();
  const tokenHash = await sha2562(token);
  const now = new Date;
  const expires = new Date(now.getTime() + sessionHours * 3600000);
  const ip = c.req.header("CF-Connecting-IP") || c.req.header("X-Forwarded-For") || undefined;
  await c.env.DB.prepare(`INSERT INTO staff_sessions
       (id, staff_id, token_hash, created_at, last_seen_at, expires_at, ip, user_agent, device_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).bind(crypto.randomUUID(), staffId, tokenHash, now.toISOString(), now.toISOString(), expires.toISOString(), ip ?? null, (c.req.header("User-Agent") || "").slice(0, 300), deviceId).run();
  return token;
}
function sessionToken(c) {
  return readCookie(c.req.raw, sessionCookieName) || c.req.header(sessionTokenHeader) || null;
}
async function currentStaff(c) {
  const token = sessionToken(c);
  if (!token)
    return null;
  const tokenHash = await sha2562(token);
  const row = await c.env.DB.prepare(`SELECT s.* FROM staff_sessions ss
       JOIN staff s ON s.id = ss.staff_id
     WHERE ss.token_hash = ? AND ss.revoked_at IS NULL AND ss.expires_at > ?
       AND s.status = 'active' AND s.deleted_at IS NULL
       AND (s.password_hash IS NOT NULL OR s.pin_hash IS NOT NULL)`).bind(tokenHash, nowIso()).first();
  if (!row)
    return null;
  await c.env.DB.prepare("UPDATE staff_sessions SET last_seen_at = ? WHERE token_hash = ?").bind(nowIso(), tokenHash).run();
  return row;
}
var hasCredential = `(password_hash IS NOT NULL OR pin_hash IS NOT NULL)`;
async function staffCount(c) {
  const row = await c.env.DB.prepare(`SELECT COUNT(*) AS n FROM staff WHERE ${hasCredential}`).first();
  return Number(row?.n ?? 0);
}
function createApp() {
  const app = new Hono3;
  app.get("/api/health", async (c) => {
    try {
      await ensureSchema(c.env.DB);
      return c.json({ ok: true, db: "ready" });
    } catch (error) {
      console.error("health schema check failed", error);
      return c.json({ ok: true, db: "error" });
    }
  });
  app.use("/api/*", async (c, next) => {
    c.header("Cache-Control", "private, no-store");
    if (!["GET", "HEAD"].includes(c.req.method) && !sameOrigin(c.req.raw, c.env))
      return fail(c, 403, "cross_origin", "Cross-origin request refused.");
    await next();
  });
  const smallBody = bodyLimit({
    maxSize: 32 * 1024,
    onError: (c) => fail(c, 413, "too_large", "Request is too large.")
  });
  app.use("/api/*", async (c, next) => {
    if (c.req.path === "/api/admin/restore")
      return next();
    if (c.req.path === "/api/settings/ewallet-qr" && c.req.method === "POST")
      return next();
    if (/^\/api\/finance\/expenses\/[^/]+\/receipt$/.test(c.req.path) && c.req.method === "POST")
      return next();
    return smallBody(c, next);
  });
  app.use("/api/*", async (c, next) => {
    try {
      await ensureSchema(c.env.DB);
    } catch (error) {
      console.error("schema check failed", c.req.path, error);
      return fail(c, 503, "database", "The database is not ready. Please try again.");
    }
    await next();
  });
  app.get("/api/session", async (c) => {
    const [count, settings, staff] = await Promise.all([
      staffCount(c),
      getSettings(c.env.DB),
      currentStaff(c)
    ]);
    return c.json({
      setupRequired: count === 0,
      staff: staff ? publicStaff(staff) : null,
      settings: settings ? {
        cafeName: settings.cafe_name,
        currency: settings.currency,
        currencySymbol: settings.currency_symbol,
        currencyDecimals: settings.currency_decimals,
        timezone: settings.timezone,
        locale: settings.default_locale,
        taxRateBp: settings.tax_rate_bp,
        taxInclusive: settings.tax_inclusive,
        maxSessionMinutes: settings.max_session_minutes,
        closingTime: settings.closing_time,
        approvalThresholdMinor: settings.approval_threshold_minor
      } : null
    });
  });
  app.post("/api/setup", async (c) => {
    const body = await c.req.json().catch(() => null);
    const fullName = typeof body?.fullName === "string" ? body.fullName.trim() : "";
    const email = typeof body?.email === "string" ? body.email.trim().toLowerCase() : "";
    const password = typeof body?.password === "string" ? body.password : "";
    if (fullName.length < 2 || fullName.length > 80)
      return fail(c, 400, "name", "Enter the owner name.");
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || email.length > 160)
      return fail(c, 400, "email", "Enter a valid e-mail address.");
    if (password.length < 8 || password.length > 200)
      return fail(c, 400, "password", "Use at least 8 characters.");
    if (await staffCount(c) > 0)
      return fail(c, 409, "setup_done", "This portal already has an owner.");
    const id = crypto.randomUUID();
    const now = nowIso();
    const passwordHash = await hashSecret(password);
    const legacy = await c.env.DB.prepare(`SELECT id FROM staff
        WHERE password_hash IS NULL AND pin_hash IS NULL
          AND role IN ('owner', 'superadmin')
        ORDER BY created_at LIMIT 1`).first();
    let ownerId = null;
    if (legacy) {
      try {
        await c.env.DB.prepare(`UPDATE staff
              SET full_name = ?, email = ?, role = 'superadmin', login_kind = 'email',
                  status = 'active', password_hash = ?, updated_at = ?
            WHERE id = ?`).bind(fullName, email, passwordHash, now, legacy.id).run();
        ownerId = legacy.id;
      } catch (error) {
        console.error("setup could not adopt the older owner row", error);
      }
    }
    if (!ownerId) {
      const inserted = await c.env.DB.prepare(`INSERT INTO staff
           (id, full_name, role, login_kind, email, password_hash, created_at, updated_at)
         SELECT ?, ?, 'superadmin', 'email', ?, ?, ?, ?
         WHERE NOT EXISTS (SELECT 1 FROM staff WHERE ${hasCredential})`).bind(id, fullName, email, passwordHash, now, now).run();
      if (!inserted.meta.changes)
        return fail(c, 409, "setup_done", "This portal already has an owner.");
      ownerId = id;
    }
    await writeAudit(c.env.DB, {
      actorId: ownerId,
      actorRole: "superadmin",
      actorName: fullName,
      action: "staff.setup",
      entityType: "staff",
      entityId: ownerId,
      after: { fullName, email, role: "superadmin" }
    });
    const token = await startSession(c, ownerId, await ensureDeviceId(c));
    cookieFor(c, token);
    return c.json({
      staff: publicStaff({
        id: ownerId,
        full_name: fullName,
        role: "superadmin",
        login_kind: "email",
        email,
        username: null
      }),
      sessionToken: token
    }, 201);
  });
  app.post("/api/auth/login", async (c) => {
    const body = await c.req.json().catch(() => null);
    const provider = body?.provider === "employee" ? "employee" : "admin";
    const identifier = typeof body?.identifier === "string" ? body.identifier.trim().toLowerCase() : "";
    const secret = typeof body?.secret === "string" ? body.secret : "";
    if (!identifier || !secret)
      return fail(c, 400, "credentials", "Enter your sign-in details.");
    const row = provider === "employee" ? await c.env.DB.prepare(`SELECT * FROM staff WHERE username = ? AND login_kind = 'username'
               AND deleted_at IS NULL`).bind(identifier).first() : await c.env.DB.prepare(`SELECT * FROM staff WHERE email = ? AND login_kind = 'email'
               AND deleted_at IS NULL`).bind(identifier).first();
    const generic = () => fail(c, 401, "invalid_credentials", "Those sign-in details do not match.");
    if (!row || row.status !== "active") {
      await verifySecret(secret, await hashSecret("not-a-real-account"));
      return generic();
    }
    if (row.locked_until && row.locked_until > nowIso())
      return fail(c, 423, "locked", `Too many attempts. Try again in ${lockMinutes} minutes.`);
    if (provider === "employee" && !/^\d{4,8}$/.test(secret))
      return fail(c, 400, "pin", "The PIN is 4 to 8 digits.");
    const ok = await verifySecret(secret, provider === "employee" ? row.pin_hash : row.password_hash);
    if (!ok) {
      const attempts = row.failed_attempts + 1;
      const lockUntil = attempts >= maxFailedAttempts ? new Date(Date.now() + lockMinutes * 60000).toISOString() : null;
      await c.env.DB.prepare("UPDATE staff SET failed_attempts = ?, locked_until = ?, updated_at = ? WHERE id = ?").bind(attempts, lockUntil, nowIso(), row.id).run();
      if (lockUntil)
        return fail(c, 423, "locked", `Too many attempts. Try again in ${lockMinutes} minutes.`);
      return generic();
    }
    await c.env.DB.prepare("UPDATE staff SET failed_attempts = 0, locked_until = NULL, last_login_at = ?, updated_at = ? WHERE id = ?").bind(nowIso(), nowIso(), row.id).run();
    await writeAudit(c.env.DB, {
      actorId: row.id,
      actorRole: row.role,
      actorName: row.full_name,
      action: "auth.login",
      entityType: "staff",
      entityId: row.id
    });
    const token = await startSession(c, row.id, await ensureDeviceId(c));
    cookieFor(c, token);
    return c.json({ staff: publicStaff(row), sessionToken: token });
  });
  app.use("/api/*", async (c, next) => {
    if (["/api/session", "/api/setup", "/api/auth/login", "/api/health"].includes(c.req.path))
      return next();
    const staff = await currentStaff(c);
    if (!staff)
      return fail(c, 401, "auth", "Sign in to continue.");
    c.set("staff", staff);
    await next();
  });
  app.post("/api/auth/logout", async (c) => {
    const token = sessionToken(c);
    if (token)
      await c.env.DB.prepare("UPDATE staff_sessions SET revoked_at = ? WHERE token_hash = ?").bind(nowIso(), await sha2562(token)).run();
    c.header("Set-Cookie", clearedCookie());
    return c.json({ ok: true });
  });
  app.get("/api/foundation", async (c) => {
    const staff = c.get("staff");
    const [settings, counts, types, tables] = await Promise.all([
      getSettings(c.env.DB),
      countRows(c.env.DB),
      c.env.DB.prepare("SELECT id, code, name, hourly_rate_minor, min_minutes FROM device_types ORDER BY sort_order").all(),
      c.env.DB.prepare("SELECT id, name, zone, seats FROM cafe_tables WHERE deleted_at IS NULL ORDER BY sort_order").all()
    ]);
    const staffList = staff.role === "employee" ? null : await c.env.DB.prepare(`SELECT id, full_name, role, login_kind, email, username
               FROM staff WHERE deleted_at IS NULL ORDER BY created_at`).all();
    return c.json({
      settings: settings && {
        cafeName: settings.cafe_name,
        currency: settings.currency,
        currencySymbol: settings.currency_symbol,
        currencyDecimals: settings.currency_decimals,
        timezone: settings.timezone,
        taxRateBp: settings.tax_rate_bp,
        maxSessionMinutes: settings.max_session_minutes,
        roundingMinutes: settings.rounding_minutes,
        minimumChargeMinutes: settings.minimum_charge_minutes,
        approvalThresholdMinor: settings.approval_threshold_minor,
        ewalletName: settings.ewallet_name,
        ewalletAddress: settings.ewallet_address,
        hasQr: Boolean(settings.ewallet_qr_r2_key),
        loyaltyEnabled: Boolean(settings.loyalty_enabled),
        loyaltyStampGoal: Number(settings.loyalty_stamp_goal ?? 0),
        loyaltyStampTrigger: settings.loyalty_stamp_trigger === "created" ? "created" : "honored",
        loyaltyRewardKind: settings.loyalty_reward_kind === "fixed" ? "fixed" : "percent",
        loyaltyRewardBp: Number(settings.loyalty_reward_bp ?? 0),
        loyaltyRewardMinor: Number(settings.loyalty_reward_minor ?? 0)
      },
      counts,
      deviceTypes: types.results ?? [],
      tables: tables.results ?? [],
      staff: staffList?.results?.map(publicStaff) ?? null
    });
  });
  registerStage1(app);
  registerStage2(app);
  registerStage3(app);
  registerStage4(app);
  registerBookingDelete(app);
  registerReceiptDelete(app);
  registerQueue(app);
  registerStaffAdmin(app);
  registerMenu(app);
  registerOrders(app);
  registerCoupons(app);
  registerLoyalty(app);
  registerLoyaltyDelete(app);
  registerReports(app);
  registerDeviceLog(app);
  registerAuditLog(app);
  registerBackup(app);
  registerInventory(app);
  registerFinance(app);
  app.notFound((c) => c.req.path.startsWith("/api/") ? fail(c, 404, "not_found", "Endpoint not found.") : c.env.ASSETS.fetch(c.req.raw));
  app.onError((error, c) => {
    console.error("request failed", c.req.method, c.req.path, error);
    return c.json({ error: { code: "server", message: "Something went wrong. Please try again." } }, 500);
  });
  return app;
}

// src/worker/pg/sql.ts
var CHART = {
  Y: "YYYY",
  m: "MM",
  d: "DD",
  H: "HH24",
  M: "MI",
  S: "SS",
  f: "SS.MS",
  j: "DDD",
  W: "WW"
};
function pgFormat(format) {
  let out = "";
  for (let index = 0;index < format.length; index += 1) {
    const char = format[index];
    if (char === "%" && index + 1 < format.length) {
      index += 1;
      const mapped = CHART[format[index]];
      if (!mapped)
        throw new Error(`strftime code %${format[index]} has no Postgres mapping`);
      out += mapped;
      continue;
    }
    out += char === '"' ? "\\\"" : `"${char}"`;
  }
  return out;
}
function rewritePragma(sql) {
  return sql.replace(/pragma_table_info\s*\(\s*'((?:[^']|'')*)'\s*\)/gi, (_match, raw2) => {
    const table = raw2.replace(/''/g, "'").replace(/'/g, "''");
    return `(SELECT column_name AS name,
       CASE data_type
         WHEN 'bigint' THEN 'INTEGER'
         WHEN 'integer' THEN 'INTEGER'
         WHEN 'smallint' THEN 'INTEGER'
         WHEN 'double precision' THEN 'REAL'
         WHEN 'real' THEN 'REAL'
         ELSE 'TEXT' END AS type,
       CASE WHEN is_nullable = 'NO' THEN 1 ELSE 0 END AS "notnull",
       CASE WHEN is_nullable = 'NO' THEN 1 ELSE 0 END AS required,
       column_default AS dflt_value,
       column_default AS fallback
     FROM information_schema.columns
    WHERE table_schema = current_schema() AND table_name = '${table}'
    ORDER BY ordinal_position)`;
  });
}
function tableListSql() {
  return `SELECT tablename AS name FROM pg_tables
     WHERE schemaname = current_schema()
       AND tablename NOT LIKE 'sqlite\\_%'
       AND tablename NOT LIKE '\\_cf%'`;
}
function rewriteStrftime(sql) {
  return sql.replace(/strftime\s*\(\s*'((?:[^']|'')*)'\s*,\s*([\s\S]+?)\s*,\s*'unixepoch'\s*\)/gi, (_match, format, value) => `to_char(to_timestamp(${value}) AT TIME ZONE 'UTC', '${pgFormat(format.replace(/''/g, "'"))}')`);
}
function rewriteGlob(sql) {
  return sql.replace(/\bNOT\s+GLOB\s+'\*\[\^0-9\]\*'/gi, "!~ '[^0-9]'");
}
function rewriteScalarMaxMin(sql) {
  let out = "";
  let index = 0;
  while (index < sql.length) {
    const match2 = /^(MAX|MIN)\s*\(/i.exec(sql.slice(index));
    if (!match2) {
      out += sql[index];
      index += 1;
      continue;
    }
    const open = index + match2[0].length - 1;
    let depth = 0;
    let close = open;
    let scalar = false;
    for (;close < sql.length; close += 1) {
      const char = sql[close];
      if (char === "(")
        depth += 1;
      else if (char === ")") {
        depth -= 1;
        if (depth === 0)
          break;
      } else if (char === "," && depth === 1)
        scalar = true;
    }
    if (scalar)
      out += `${match2[1].toUpperCase() === "MAX" ? "GREATEST" : "LEAST"}${sql.slice(open, close + 1)}`;
    else
      out += sql.slice(index, close + 1);
    index = close + 1;
  }
  return out;
}
function rewriteGroupConcat(sql) {
  let out = "";
  let index = 0;
  while (index < sql.length) {
    const match2 = /^GROUP_CONCAT\s*\(/i.exec(sql.slice(index));
    if (!match2) {
      out += sql[index];
      index += 1;
      continue;
    }
    const open = index + match2[0].length - 1;
    let depth = 0;
    let close = open;
    let separator = -1;
    let single = false;
    let double = false;
    for (;close < sql.length; close += 1) {
      const char = sql[close];
      if (single) {
        if (char === "'")
          single = false;
        continue;
      }
      if (double) {
        if (char === '"')
          double = false;
        continue;
      }
      if (char === "'") {
        single = true;
        continue;
      }
      if (char === '"') {
        double = true;
        continue;
      }
      if (char === "(")
        depth += 1;
      else if (char === ")") {
        depth -= 1;
        if (depth === 0)
          break;
      } else if (char === "," && depth === 1 && separator < 0)
        separator = close;
    }
    const inner = sql.slice(open + 1, close);
    const split = separator < 0 ? -1 : separator - open - 1;
    const value = (split < 0 ? inner : inner.slice(0, split)).trim();
    const glue = split < 0 ? "','" : inner.slice(split + 1).trim();
    out += `string_agg((${value})::text, ${glue})`;
    index = close + 1;
  }
  return out;
}
function replacePlaceholders(sql) {
  let out = "";
  let position = 0;
  let state = "plain";
  for (let index = 0;index < sql.length; index += 1) {
    const char = sql[index];
    const next = sql[index + 1];
    if (state === "plain") {
      if (char === "'") {
        state = "single";
      } else if (char === '"') {
        state = "double";
      } else if (char === "-" && next === "-") {
        state = "line";
      } else if (char === "/" && next === "*") {
        state = "block";
      } else if (char === "?") {
        position += 1;
        out += `$${position}`;
        continue;
      }
      out += char;
      continue;
    }
    out += char;
    if (state === "single" && char === "'") {
      if (next === "'") {
        out += next;
        index += 1;
      } else
        state = "plain";
    } else if (state === "double" && char === '"') {
      if (next === '"') {
        out += next;
        index += 1;
      } else
        state = "plain";
    } else if (state === "line" && char === `
`) {
      state = "plain";
    } else if (state === "block" && char === "*" && next === "/") {
      out += next;
      index += 1;
      state = "plain";
    }
  }
  return out;
}
function withConflictClause(sql) {
  return `${sql.replace(/[\s;]+$/, "")} ON CONFLICT DO NOTHING`;
}
function refuse(sql, translated) {
  const leftovers = [
    [/\bstrftime\s*\(/i, "strftime()"],
    [/\bGLOB\b/i, "GLOB"],
    [/pragma_\w+/i, "pragma_*"],
    [/\bsqlite_\w+/i, "sqlite_*"],
    [/\bINSERT\s+OR\b/i, "INSERT OR"],
    [/\bAUTOINCREMENT\b/i, "AUTOINCREMENT"],
    [/\bCOLLATE\s+NOCASE\b/i, "COLLATE NOCASE"]
  ];
  for (const [pattern, label] of leftovers) {
    if (pattern.test(translated))
      throw new Error(`Postgres translation left ${label} in: ${sql.replace(/\s+/g, " ").slice(0, 200)}`);
  }
}
function toPostgres(sql) {
  let out = sql;
  const isCreateTable = /^\s*CREATE\s+TABLE/i.test(out);
  if (isCreateTable) {
    out = out.replace(/\s+STRICT\s*$/i, "").replace(/\bREAL\b/gi, "double precision");
  }
  out = out.replace(/\s+COLLATE\s+NOCASE\b/gi, "");
  out = out.replace(/\bDROP\s+TABLE\s+(IF\s+EXISTS\s+)?("[^"]+"|\w+)(?!\s+CASCADE)/gi, (match2) => `${match2} CASCADE`);
  out = out.replace(/SELECT\s+name\s+FROM\s+sqlite_master[\s\S]*$/i, () => tableListSql());
  out = rewritePragma(out);
  out = rewriteStrftime(out);
  out = rewriteGlob(out);
  out = rewriteScalarMaxMin(out);
  out = rewriteGroupConcat(out);
  out = out.replace(/\bsubstr\s*\(/gi, "substring(");
  out = out.replace(/\bAS\s+REAL\b/gi, "AS double precision");
  if (/\bINSERT\s+OR\s+IGNORE\s+INTO\b/i.test(out)) {
    out = withConflictClause(out.replace(/\bINSERT\s+OR\s+IGNORE\s+INTO\b/gi, "INSERT INTO"));
  }
  out = replacePlaceholders(out);
  refuse(sql, out);
  return out;
}

// src/worker/pg/database.ts
function normalizeParam(value) {
  if (value === undefined)
    return null;
  if (typeof value === "boolean")
    return value ? 1 : 0;
  if (value instanceof Date)
    return value.toISOString();
  if (value instanceof ArrayBuffer)
    return new Uint8Array(value);
  return value;
}

class PgStatement {
  db;
  sql;
  params;
  constructor(db, sql, params) {
    this.db = db;
    this.sql = sql;
    this.params = params;
  }
  bind(...values) {
    return new PgStatement(this.db, this.sql, values.map(normalizeParam));
  }
  async all() {
    const result = await this.db.execute(this.sql, this.params);
    return {
      results: result.rows,
      success: true,
      meta: { changes: 0, last_row_id: 0, duration: 0 }
    };
  }
  async first(column) {
    const result = await this.db.execute(this.sql, this.params);
    const row = result.rows[0];
    if (!row)
      return null;
    return column ? row[column] : row;
  }
  async run() {
    const result = await this.db.execute(this.sql, this.params);
    return {
      results: [],
      success: true,
      meta: { changes: result.rowCount, last_row_id: 0, duration: 0 }
    };
  }
}

class PgDatabase {
  runner;
  translated = new Map;
  constructor(runner) {
    this.runner = runner;
  }
  prepare(sql) {
    return new PgStatement(this, sql, []);
  }
  sql(sql) {
    let value = this.translated.get(sql);
    if (value === undefined) {
      value = toPostgres(sql);
      this.translated.set(sql, value);
    }
    return value;
  }
  async execute(sql, params) {
    const lease = await this.runner.acquire();
    try {
      return await lease.client.query(this.sql(sql), params);
    } finally {
      lease.release();
    }
  }
  async batch(statements) {
    if (statements.length === 0)
      return [];
    const lease = await this.runner.acquire();
    const results = [];
    try {
      await lease.client.query("BEGIN");
      for (const statement of statements) {
        const result = await lease.client.query(this.sql(statement.sql), statement.params);
        results.push({
          results: result.rows,
          success: true,
          meta: { changes: result.rowCount, last_row_id: 0, duration: 0 }
        });
      }
      await lease.client.query("COMMIT");
      return results;
    } catch (error) {
      await lease.client.query("ROLLBACK").catch(() => {
        return;
      });
      throw error;
    } finally {
      lease.release();
    }
  }
}

// src/worker/pg/driver.ts
var modulePromise = null;
function loadPg() {
  modulePromise ??= import("pg").then((loaded) => {
    const pg = loaded.default ?? loaded;
    pg.types.setTypeParser(20, (value) => Number(value));
    pg.types.setTypeParser(1700, (value) => Number(value));
    return pg;
  }).catch((error) => {
    modulePromise = null;
    throw error;
  });
  return modulePromise;
}
function sslFor(connectionString) {
  let url;
  try {
    url = new URL(connectionString);
  } catch {
    return { rejectUnauthorized: false };
  }
  const mode = (url.searchParams.get("sslmode") ?? url.searchParams.get("ssl") ?? "").toLowerCase();
  if (mode === "disable" || mode === "false")
    return false;
  if (["localhost", "127.0.0.1", "[::1]", "::1"].includes(url.hostname))
    return false;
  return { rejectUnauthorized: false };
}
var SSL_PARAMS = [
  "sslmode",
  "ssl",
  "sslrootcert",
  "sslcert",
  "sslkey",
  "sslnegotiation"
];
function withoutSslParams(connectionString) {
  try {
    const url = new URL(connectionString);
    let touched = false;
    for (const name of SSL_PARAMS) {
      if (!url.searchParams.has(name))
        continue;
      url.searchParams.delete(name);
      touched = true;
    }
    return touched ? url.toString() : connectionString;
  } catch {
    return connectionString;
  }
}
function createPoolRunner(connectionString) {
  let poolPromise = null;
  const pool = () => {
    poolPromise ??= loadPg().then((pg) => new pg.Pool({
      connectionString: withoutSslParams(connectionString),
      ssl: sslFor(connectionString),
      max: Number(process.env.PG_POOL_MAX ?? 4),
      idleTimeoutMillis: 1e4,
      connectionTimeoutMillis: 1e4
    }));
    return poolPromise;
  };
  return {
    async acquire() {
      const client = await (await pool()).connect();
      return {
        client: {
          async query(sql, params = []) {
            const result = await client.query(sql, params);
            return { rows: result.rows, rowCount: result.rowCount ?? 0 };
          }
        },
        release: () => client.release()
      };
    }
  };
}

// src/worker/pg/files.ts
var MAX_CHUNK = 32768;
function toBase642(bytes) {
  let binary = "";
  for (let index = 0;index < bytes.length; index += MAX_CHUNK)
    binary += String.fromCharCode(...bytes.subarray(index, index + MAX_CHUNK));
  return btoa(binary);
}
function fromBase642(value) {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0;index < binary.length; index += 1)
    bytes[index] = binary.charCodeAt(index);
  return bytes;
}

class PgFiles {
  db;
  ensured = null;
  constructor(db) {
    this.db = db;
  }
  ensure() {
    if (!this.ensured) {
      this.ensured = this.db.prepare(`CREATE TABLE IF NOT EXISTS app_files (
             key          TEXT PRIMARY KEY,
             content_type TEXT,
             bytes_base64 TEXT NOT NULL,
             updated_at   TEXT NOT NULL
           )`).run().then(() => {
        return;
      }).catch((error) => {
        this.ensured = null;
        throw error;
      });
    }
    return this.ensured;
  }
  async put(key, value, options) {
    await this.ensure();
    const bytes = value instanceof Uint8Array ? value : new Uint8Array(value);
    await this.db.prepare(`INSERT INTO app_files (key, content_type, bytes_base64, updated_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT (key) DO UPDATE SET
           content_type = excluded.content_type,
           bytes_base64 = excluded.bytes_base64,
           updated_at = excluded.updated_at`).bind(key, options?.httpMetadata?.contentType ?? null, toBase642(bytes), new Date().toISOString()).run();
  }
  async get(key) {
    await this.ensure();
    const row = await this.db.prepare("SELECT content_type, bytes_base64 FROM app_files WHERE key = ?").bind(key).first();
    if (!row)
      return null;
    return {
      body: fromBase642(row.bytes_base64),
      httpMetadata: { contentType: row.content_type ?? undefined }
    };
  }
  async delete(key) {
    await this.ensure();
    await this.db.prepare("DELETE FROM app_files WHERE key = ?").bind(key).run();
  }
}

// src/vercel/entry.ts
var app = createApp();
var CONNECTION_VARS = [
  "DATABASE_URL",
  "POSTGRES_URL",
  "POSTGRES_PRISMA_URL",
  "DATABASE_URL_UNPOOLED",
  "POSTGRES_URL_NON_POOLING",
  "PG_CONNECTION_STRING",
  "SUPABASE_DB_URL",
  "DATABASE_POSTGRES_URL",
  "DB_URL"
];
var DB_HINT_VARS = [
  ...CONNECTION_VARS,
  "PGHOST",
  "PGUSER",
  "PGDATABASE",
  "PGURL",
  "SUPABASE_URL"
];
function presentDbVariables() {
  return DB_HINT_VARS.filter((name) => Boolean(process.env[name]?.trim()));
}
function connectionStringFrom(env) {
  for (const name of CONNECTION_VARS) {
    const value = env[name]?.trim();
    if (value)
      return value;
  }
  return null;
}
var cached = null;
function runtimeEnv() {
  if (cached)
    return cached;
  const connectionString = connectionStringFrom(process.env);
  if (!connectionString)
    throw new Error(`No Postgres connection string is set. Add one of ${CONNECTION_VARS.join(", ")} to this project.`);
  const db = new PgDatabase(createPoolRunner(connectionString));
  cached = {
    DB: db,
    FILES: new PgFiles(db),
    ASSETS: {
      fetch: async () => new Response("Not found", { status: 404 })
    },
    APP_ORIGIN: process.env.APP_ORIGIN
  };
  return cached;
}
function restorePath(request) {
  const url = new URL(request.url);
  if (url.pathname !== "/api" && url.pathname !== "/api/index")
    return request;
  const original = request.headers.get("x-vercel-original-path") ?? request.headers.get("x-forwarded-uri");
  if (!original)
    return request;
  const [path, query] = original.split("?");
  if (!path.startsWith("/api/"))
    return request;
  const restored = new URL(url);
  restored.pathname = path;
  restored.search = query ? `?${query}` : "";
  const body = request.method === "GET" || request.method === "HEAD" ? undefined : request.body;
  return new Request(restored, {
    method: request.method,
    headers: request.headers,
    body,
    duplex: "half"
  });
}
function json(body, status) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "private, no-store"
    }
  });
}
var entry_default = {
  async fetch(request) {
    let env;
    try {
      env = runtimeEnv();
    } catch (error) {
      console.error("portal runtime unavailable", error);
      const reason = error instanceof Error ? error.message : "unknown error";
      if (new URL(request.url).pathname === "/api/health")
        return json({ ok: true, db: "unconfigured", reason, present: presentDbVariables() }, 200);
      return json({ error: "server_unconfigured", message: reason }, 503);
    }
    try {
      return await app.fetch(restorePath(request), env);
    } catch (error) {
      console.error("portal request failed", error);
      return json({ error: "server_error", message: "The server could not complete this request." }, 500);
    }
  }
};
export {
  entry_default as default,
  connectionStringFrom
};
