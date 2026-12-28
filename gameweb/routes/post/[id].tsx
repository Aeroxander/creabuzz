import { useParams } from 'one'
import { PostPage } from '../../src/features/posts/PostPage'

export default function PostRoute() {
  const { id } = useParams<{ id: string }>()
  return <PostPage id={id ?? ''} key={id ?? ''} />
}
