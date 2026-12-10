"""Ticket-bound browser relay; writes only to isolated sandbox API."""
from fastapi import APIRouter, Depends, Request, HTTPException
from sqlalchemy.orm import Session
from starlette.concurrency import run_in_threadpool
from starlette.responses import JSONResponse, Response
from ..database import get_db
from ..services import preview_access, preview_runner, preview_fonts

router = APIRouter(tags=['preview-browser'])
API_METHODS = {'GET','HEAD','POST','PUT','PATCH','DELETE','OPTIONS'}
MAX_REQUEST = 65536

_ACCESS_CHECK = 'api/__gateway_preview_access__'


def _access_check_response(status: int):
    # Only an opaque preview frame can read this bounded status response.
    # No worker call, ticket renewal, project data, or browser credentials.
    headers = {'Access-Control-Allow-Origin': 'null', 'Cache-Control': 'no-store',
               'Vary': 'Origin'}
    if status == 204:
        return Response(status_code=204, headers=headers)
    return JSONResponse({'error': 'preview_access_unavailable'}, status_code=status, headers=headers)

@router.api_route('/preview/{ticket}/{asset_path:path}', methods=list(API_METHODS))
async def browser_asset(ticket: str, asset_path: str, request: Request, db: Session = Depends(get_db)):
    access_check = (asset_path == _ACCESS_CHECK and request.method == 'GET'
                    and request.headers.get('origin') == 'null'
                    and preview_access.is_preview_host(request))
    try:
        workspace, gateway, lease = await run_in_threadpool(preview_access.authorize,ticket,request,db)
    except HTTPException as error:
        if access_check and error.status_code in {401, 404, 409, 503}:
            return _access_check_response(error.status_code)
        raise
    if access_check:
        return _access_check_response(204)
    path = '/' + asset_path
    api_path = path == '/api' or path.startswith('/api/')
    mutation = request.method not in {'GET','HEAD'}
    if mutation and (not api_path or request.headers.get('origin') != 'null'):
        raise HTTPException(403,'Only opaque sandbox API requests are permitted')
    if request.url.query:
        path += '?' + request.url.query
    body = bytearray()
    content_type = request.headers.get('content-type','').split(';')[0].lower()
    authorization = request.headers.get('authorization','')
    if len(authorization)>4096 or any(ord(c)<32 or ord(c)>126 for c in authorization):
        raise HTTPException(400,'Invalid sandbox authorization')
    if mutation and request.method!='OPTIONS':
        if content_type not in {'','application/json','application/x-www-form-urlencoded','text/plain'}:
            raise HTTPException(415,'Unsupported sandbox request type')
        async for chunk in request.stream():
            if len(body)+len(chunk)>MAX_REQUEST:raise HTTPException(413,'Sandbox request too large')
            body.extend(chunk)
    # The preflight itself does not execute project code. A valid ticket and
    # opaque sandbox origin are still mandatory; the actual request goes
    # through the worker's independent API/lease checks.
    if path.startswith('/'+preview_fonts.PREFIX):
        if request.method not in {'GET','HEAD'}:
            raise HTTPException(403,'Shared fonts are read only')
        try:
            data, media_type = await run_in_threadpool(preview_fonts.fetch,path)
            response = Response(data,media_type=media_type)
        except (OSError, ValueError, OverflowError):
            response = Response('Font asset not installed',status_code=404,media_type='text/plain')
    elif request.method == 'OPTIONS':
        requested_method = request.headers.get('access-control-request-method','').upper()
        requested_headers = {name.strip().lower() for name in request.headers.get('access-control-request-headers','').split(',') if name.strip()}
        if requested_method not in API_METHODS - {'OPTIONS'} or not requested_headers <= {'content-type','authorization'}:
            raise HTTPException(403,'Unsupported sandbox API preflight')
        response = Response(status_code=204)
    else:
        try:
            response = await run_in_threadpool(preview_runner.fetch_asset,workspace,path,
                relay_prefix='/preview/'+ticket+'/',browser_lease=lease,method=request.method,
                request_body=bytes(body),content_type=content_type,authorization=authorization)
        except HTTPException as error:
            # Authorized relay errors must reach the application as a bounded
            # HTTP response rather than being hidden by CORS as Failed to fetch.
            if not api_path:
                raise
            response = JSONResponse({'detail':error.detail},status_code=error.status_code)
    _, origin = preview_access.origins()
    policy = "sandbox allow-scripts allow-forms; form-action 'none'; frame-ancestors "+gateway
    # Every browser preview may read its isolated relay origin, never internet APIs.
    # Form events work, but native form navigation and external connections do not.
    policy += "; default-src 'none'; script-src "+origin+" 'unsafe-inline' 'unsafe-eval' blob:; style-src "+origin+" 'unsafe-inline'; img-src "+origin+" data: blob:; font-src "+origin+" data:; connect-src "+origin+"; worker-src blob:; base-uri "+origin+"; object-src 'none'"
    if 'X-Preview-Sandbox' in response.headers:
        del response.headers['X-Preview-Sandbox']
    response.headers['Content-Security-Policy']=policy
    response.headers['Referrer-Policy']='no-referrer'
    response.headers['Access-Control-Allow-Origin']='*'
    response.headers['Access-Control-Allow-Methods']='GET,HEAD,POST,PUT,PATCH,DELETE,OPTIONS'
    response.headers['Access-Control-Allow-Headers']='content-type,authorization'
    response.headers['Cross-Origin-Resource-Policy']='cross-origin'
    request.state.public_preview_response=True
    if request.method=='HEAD':response.body=b''
    return response
