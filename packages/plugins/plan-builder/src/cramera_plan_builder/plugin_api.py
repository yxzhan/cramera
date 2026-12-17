"""
The plugin API, version 1 (:func:`api_version`): everything a viewer plugin built on the
plan builder needs, in one module, so a plugin imports this facade and the protocol
(:mod:`cramera_protocol`) and nothing else of cramera.

It holds the viewer's plugin interface (a plugin subclasses :class:`ViewerPlugin`,
declares routes and raises subclasses of :class:`ViewerError`, which a route answers
with the error's message and status), the plan builder's services
(:class:`PlanBuilderServices`: its saved plans, the configured robot profile, the object
catalogue, the page that opens a plan and, since plugin API 1.3, where a person moved
the environments' furniture), the interface of goal editors (:class:`GoalEditor`, since
plugin API 1.2), the topics a plugin offers its pages in the viewer's update stream
(:class:`Topic` and :class:`UpdateSignal`, since plugin API 1.4) and the identifier
registry. Names leave it only with a new major version; a new minor version only adds
names. The browser side is the JavaScript SDK the viewer serves at ``/sdk/v1/index.js``.
"""

from __future__ import annotations

from cramera.exceptions import ViewerError
from cramera.http.messages import HttpMethod, Request, Response
from cramera.plugins import (
    PLUGIN_API_VERSION,
    NavigationEntry,
    PageEntry,
    PanelEntry,
    PluginContext,
    PluginPrefixRoute,
    PluginRoute,
    RouteDeclaration,
    ViewerPlugin,
)
from cramera.updates import Topic, UpdateSignal
from cramera_plan_builder.goal_editors import GoalEditor, GoalEditorFit
from cramera_plan_builder.layouts import LayoutStore
from cramera_plan_builder.plans import PlanStore
from cramera_plan_builder.profiles import ConfiguredProfile
from cramera_plan_builder.services import PlanBuilderServices
from cramera_protocol.goal_editors import GeneratedPlan, GoalGeneration
from cramera_protocol.object_library import ObjectCatalog
from cramera_protocol.registry import IdKind, IdStatus, Registry
from cramera_protocol.version import ProtocolVersion
from cramera_protocol.viewer import NavigationGroup

__all__ = [
    "ConfiguredProfile",
    "GeneratedPlan",
    "GoalEditor",
    "GoalEditorFit",
    "GoalGeneration",
    "HttpMethod",
    "IdKind",
    "IdStatus",
    "LayoutStore",
    "NavigationEntry",
    "NavigationGroup",
    "ObjectCatalog",
    "PageEntry",
    "PanelEntry",
    "PlanBuilderServices",
    "PlanStore",
    "PluginContext",
    "PluginPrefixRoute",
    "PluginRoute",
    "Registry",
    "Request",
    "Response",
    "RouteDeclaration",
    "Topic",
    "UpdateSignal",
    "ViewerError",
    "ViewerPlugin",
    "api_version",
]

# %% version


def api_version() -> ProtocolVersion:
    """
    :return: The version of the plugin API this installation offers; the viewer refuses
        a plugin whose :meth:`ViewerPlugin.api_version` has another major version.
    """
    return PLUGIN_API_VERSION
