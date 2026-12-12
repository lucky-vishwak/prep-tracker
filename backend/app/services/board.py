"""Board trees: items with up to three levels of sub-items."""
from __future__ import annotations

import uuid
from collections import defaultdict
from dataclasses import dataclass, field

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from ..models import Item


@dataclass
class Node:
    item: Item
    children: list[Node] = field(default_factory=list)

    @property
    def done(self) -> bool:
        return all(c.done for c in self.children) if self.children else self.item.done

    def count(self) -> tuple[int, int]:
        """(done, total) over every descendant."""
        d = t = 0
        for c in self.children:
            cd, ct = c.count()
            d, t = d + cd + c.done, t + ct + 1
        return d, t

    def walk(self):
        for c in self.children:
            yield c
            yield from c.walk()

    def first_open(self) -> str:
        for c in self.walk():
            if not c.children and not c.done:
                return c.item.title
        return ""


async def load_items(session: AsyncSession, plan_id: uuid.UUID) -> list[Item]:
    rows = await session.scalars(select(Item).where(Item.plan_id == plan_id).order_by(Item.position))
    return list(rows)


def build_forest(items: list[Item]) -> dict[uuid.UUID, list[Node]]:
    """Top-level nodes per group id, children attached and ordered."""
    nodes = {i.id: Node(i) for i in items}
    roots: dict[uuid.UUID, list[Node]] = defaultdict(list)
    for i in items:
        if i.parent_id and i.parent_id in nodes:
            nodes[i.parent_id].children.append(nodes[i.id])
        else:
            roots[i.group_id].append(nodes[i.id])
    return roots


def set_done(node: Node, done: bool) -> None:
    node.item.done = done
    for c in node.children:
        set_done(c, done)
