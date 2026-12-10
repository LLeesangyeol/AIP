import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  FiLock,
  FiMessageCircle,
  FiPlus,
  FiRefreshCw,
  FiSearch,
  FiUnlock,
  FiX,
} from 'react-icons/fi'
import {
  createGroupChatRoom,
  createPrivateChatRoom,
  downloadChatFile,
  getChatMemberCandidates,
  getChatMessages,
  getChatRoomMembers,
  getChatRooms,
  inviteChatMembers,
  leaveChatRoom,
  markChatRoomAsRead,
  updateChatRoomName,
  uploadChatFile,
} from '../../api/chatApi'
import '../../style/chat.css'
import { session } from '../../utils/storageUtils'
import ChatRoomWindow from '../chat/ChatRoomWindow'

// 새로고침 후에도 로그인 사용자를 찾을 수 있도록 세션에 저장된 사용자 정보를 읽는다.
const getStoredUser = () => {
  try {
    return JSON.parse(sessionStorage.getItem('user') || '{}')
  } catch {
    return {}
  }
}

const CHAT_SOCKET_ERROR_MESSAGE = '실시간 채팅 서버에 연결하지 못했습니다. 다른 기능은 정상적으로 사용할 수 있습니다.'

// 현재 실행 환경을 기준으로 백엔드 WebSocket 주소를 만든다.
const getBackendWsBase = () => {
  const protocol = window.location.protocol === 'https:' ? 'wss' : 'ws'
  const host = window.location.hostname
  const port = window.location.port

  if (port && port !== '9090') return `${protocol}://${host}:9090/api/ws`
  return `${protocol}://${window.location.host}/api/ws`
}

const getSockJsHttpBases = () => {
  if (import.meta.env.VITE_CHAT_HTTP_URL) return [import.meta.env.VITE_CHAT_HTTP_URL.replace(/\/$/, '')]

  const apiUrl = import.meta.env.VITE_API_URL
  if (apiUrl?.startsWith('http')) {
    const normalizedApiUrl = apiUrl.replace(/\/$/, '')
    return [`${normalizedApiUrl}/ws`]
  }

  return [getBackendWsBase().replace(/^ws/, 'http')]
}

const formatChatTime = value => {
  if (!value) return ''
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''

  return new Intl.DateTimeFormat('ko-KR', {
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(date)
}

// 서버와 임시 메시지 모두 비교할 수 있도록 메시지 ID 형식을 통일한다.
const normalizeMessage = message => ({
  ...message,
  messageId: message.messageId ?? `${message.roomId || 'temp'}-${message.sentAt || Date.now()}-${message.content || message.fileName || ''}`,
})

// WebSocket 수신과 화면 선반영이 겹쳐 같은 메시지가 두 번 표시되는 것을 막는다.
const isSameMessage = (left, right) => {
  if (left.messageId === right.messageId) return true

  const leftTime = new Date(left.sentAt || 0).getTime()
  const rightTime = new Date(right.sentAt || 0).getTime()
  return left.senderEmpNo === right.senderEmpNo
    && left.content === right.content
    && left.fileUrl === right.fileUrl
    && Math.abs(leftTime - rightTime) <= 1500
}

// API마다 다르게 내려올 수 있는 채팅방 ID 필드를 숫자 하나로 통일한다.
const normalizeRoomId = value => {
  const roomId = typeof value === 'object'
    ? value?.roomId ?? value?.id ?? value?.chatRoomId ?? value?.data
    : value
  const numericRoomId = Number(roomId)
  return Number.isFinite(numericRoomId) ? numericRoomId : null
}

const CHAT_AUTH_ERROR_MESSAGE = '채팅 인증이 만료되었거나 권한이 없습니다. 다시 로그인 후 확인해주세요.'
const CHAT_SERVER_ERROR_MESSAGE = '채팅 서버에서 오류가 발생했습니다. 백엔드 채팅 API 응답을 확인해주세요.'

const getChatRequestErrorMessage = error => {
  const status = error?.response?.status
  if (status === 401 || status === 403) return CHAT_AUTH_ERROR_MESSAGE
  if (status >= 500) return CHAT_SERVER_ERROR_MESSAGE
  return '채팅 정보를 불러오지 못했습니다. 잠시 후 다시 시도해주세요.'
}

// 사용자 직급에 맞는 프로필 색상 CSS 클래스를 반환한다.
const getPositionAvatarClass = position => {
  const normalizedPosition = String(position || '').replace(/\s/g, '')

  if (normalizedPosition.includes('원장')) return 'position-director'
  if (
    normalizedPosition.includes('센터장')
    || normalizedPosition.includes('부서장')
    || normalizedPosition.includes('본부장')
  ) return 'position-center-head'
  if (normalizedPosition.includes('팀장')) return 'position-team-head'
  if (
    normalizedPosition.includes('사원')
    || normalizedPosition.includes('직원')
    || normalizedPosition.includes('주임')
    || normalizedPosition.includes('대리')
  ) return 'position-staff'
  return 'position-default'
}

const POSITION_AVATAR_COLORS = {
  'position-director': '#f05d4e',
  'position-center-head': '#7457c7',
  'position-team-head': '#397bd6',
  'position-staff': '#159a95',
  'position-default': '#788894',
}

// 그룹 채팅 프로필 원을 멤버 직급 비율에 따라 여러 색으로 나눈다.
const getGroupAvatarBackground = (members, memberCandidates, currentUser) => {
  const activeMembers = Array.isArray(members) ? members : []
  if (activeMembers.length === 0) return undefined

  const positionByEmpNo = new Map(
    memberCandidates.map(member => [member.empNo, member.position])
  )
  if (currentUser?.empNo) {
    positionByEmpNo.set(currentUser.empNo, currentUser.position)
  }

  const colorCounts = new Map()
  activeMembers.forEach(member => {
    const position = member.position || positionByEmpNo.get(member.empNo)
    const positionClass = getPositionAvatarClass(position)
    const color = POSITION_AVATAR_COLORS[positionClass]
    colorCounts.set(color, (colorCounts.get(color) || 0) + 1)
  })

  let accumulated = 0
  const segments = Array.from(colorCounts.entries()).map(([color, count]) => {
    const start = accumulated
    accumulated += (count / activeMembers.length) * 100
    return `${color} ${start}% ${accumulated}%`
  })

  return `conic-gradient(${segments.join(', ')})`
}

// 과거 메시지와 실시간 메시지를 합치면서 중복을 제거하고 시간순으로 정렬한다.
const mergeMessages = messages => {
  const merged = []
  messages.forEach(message => {
    const normalized = normalizeMessage(message)
    if (!merged.some(item => isSameMessage(item, normalized))) {
      merged.push(normalized)
    }
  })
  return sortOldestFirst(merged)
}

const sortOldestFirst = messages => [...messages]
  .sort((a, b) => new Date(a.sentAt || 0).getTime() - new Date(b.sentAt || 0).getTime())
  .map(normalizeMessage)

// 1:1 채팅은 상대 이름, 그룹 채팅은 사용자가 지정한 방 이름을 표시한다.
const getRoomDisplayName = (room, currentEmpNo) => {
  const activeMembers = Array.isArray(room.members) ? room.members : []
  const visibleMembers = activeMembers.filter(member => member.empNo !== currentEmpNo)
  const memberNames = visibleMembers
    .map(member => member.name)
    .filter(Boolean)

  if (room.type === 'GROUP' && room.name?.trim()) return room.name.trim()
  if (memberNames.length > 0) return memberNames.join(', ')
  return room.name || '채팅방'
}

// 중복된 1:1 방을 정리하고 최근 메시지가 있는 채팅방부터 정렬한다.
const normalizeChatRooms = (rooms, currentEmpNo) => {
  const roomMap = new Map()

  rooms.forEach(room => {
    const normalizedRoom = {
      ...room,
      name: getRoomDisplayName(room, currentEmpNo),
    }
    const otherMemberKey = room.type === 'PRIVATE'
      ? room.members
        ?.filter(member => member.empNo !== currentEmpNo)
        .map(member => member.empNo)
        .sort()
        .join(',')
      : ''
    const key = room.type === 'PRIVATE'
      ? `PRIVATE:${otherMemberKey || room.name || room.roomId}`
      : `ROOM:${room.roomId}`
    const previous = roomMap.get(key)

    if (!previous) {
      roomMap.set(key, normalizedRoom)
      return
    }

    const previousTime = new Date(previous.lastMessageAt || 0).getTime()
    const currentTime = new Date(room.lastMessageAt || 0).getTime()
    if (currentTime >= previousTime) roomMap.set(key, normalizedRoom)
  })

  return Array.from(roomMap.values()).sort((left, right) => {
    const leftTime = new Date(left.lastMessageAt || left.createdAt || 0).getTime()
    const rightTime = new Date(right.lastMessageAt || right.createdAt || 0).getTime()

    if (rightTime !== leftTime) return rightTime - leftTime
    return (normalizeRoomId(right.roomId) || 0) - (normalizeRoomId(left.roomId) || 0)
  })
}

const getInitialWindowPosition = () => {
  if (typeof window === 'undefined') return { x: 420, y: 82 }
  return {
    x: Math.max(24, window.innerWidth - 434),
    y: 82,
  }
}

const clamp = (value, min, max) => Math.min(Math.max(value, min), max)

export default function Chat({
  user,
  windowMode = false,
  isWindowOpen = true,
  onCloseChatWindow,
  onOpenChatWindow,
  contactRequest,
  onContactRequestHandled,
  onUnreadCountChange,
  onNotification,
}) {
  const storedUser = useMemo(() => getStoredUser(), [])
  const currentUser = user || storedUser
  const currentEmpNo = currentUser?.empNo

  // 채팅방, 메시지, 멤버처럼 서버에서 받아 화면 전체가 공유하는 데이터 상태이다.
  const [rooms, setRooms] = useState([])
  const [messagesByRoom, setMessagesByRoom] = useState({})
  const [messagePageByRoom, setMessagePageByRoom] = useState({})
  const [hasOlderMessagesByRoom, setHasOlderMessagesByRoom] = useState({})
  const [loadingOlderRoomIds, setLoadingOlderRoomIds] = useState([])
  const [uploadingRoomIds, setUploadingRoomIds] = useState([])
  const [roomMembersByRoom, setRoomMembersByRoom] = useState({})
  const [openRoomIds, setOpenRoomIds] = useState(() => session.getChatOpenRoomIds())

  // 채팅방 생성/초대 모달과 각 비동기 작업의 화면 상태이다.
  const [leavingRoomIds, setLeavingRoomIds] = useState([])
  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false)
  const [inviteRoomId, setInviteRoomId] = useState(null)
  const [memberInput, setMemberInput] = useState('')
  const [memberCandidates, setMemberCandidates] = useState([])
  const [memberSearch, setMemberSearch] = useState('')
  const [selectedMemberEmpNos, setSelectedMemberEmpNos] = useState([])
  const [modalRoomName, setModalRoomName] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [socketStatus, setSocketStatus] = useState('disconnected')

  // PC 메신저처럼 채팅 목록 창을 이동하거나 크기를 조절하기 위한 상태이다.
  const [isWindowPositionLocked, setIsWindowPositionLocked] = useState(false)
  const [windowPosition, setWindowPosition] = useState(getInitialWindowPosition)
  const [windowSize, setWindowSize] = useState(() => ({
    width: Math.min(400, window.innerWidth - 32),
    height: Math.min(630, window.innerHeight - 48),
  }))

  const totalUnreadCount = useMemo(
    () => rooms.reduce((total, room) => total + Math.max(0, Number(room.unreadCount) || 0), 0),
    [rooms]
  )

  useEffect(() => {
    onUnreadCountChange?.(totalUnreadCount)
  }, [onUnreadCountChange, totalUnreadCount])

  // WebSocket 콜백은 오래 유지되므로 최신 상태를 참조할 값은 ref에도 보관한다.
  const stompClientRef = useRef(null)
  const chatWindowRef = useRef(null)
  const subscribedRoomsRef = useRef(new Map())
  const openRoomIdsRef = useRef(openRoomIds)
  const restoredOpenRoomIdsRef = useRef(new Set(openRoomIds))
  const hydratedOpenRoomIdsRef = useRef(new Set())
  const roomsRef = useRef([])
  const isWindowOpenRef = useRef(isWindowOpen)
  const openInvitedRoomRef = useRef(null)
  const processedContactRequestRef = useRef(null)
  const onNotificationRef = useRef(onNotification)
  useEffect(() => { onNotificationRef.current = onNotification }, [onNotification])

  // REST API로 사용자가 참여 중인 채팅방 목록을 다시 불러온다.
  const loadRooms = useCallback(async ({ showLoading = false } = {}) => {
    if (showLoading) setLoading(true)
    setError('')
    try {
      const data = await getChatRooms()
      const normalizedRooms = normalizeChatRooms(data, currentEmpNo)
      setRooms(normalizedRooms)
      setRoomMembersByRoom(prev => {
        const next = { ...prev }
        normalizedRooms.forEach(room => {
          if (Array.isArray(room.members)) next[normalizeRoomId(room.roomId)] = room.members
        })
        return next
      })
      return normalizedRooms
    } catch (err) {
      console.error('채팅방 목록 조회 실패', err)
      setError(getChatRequestErrorMessage(err))
      return []
    } finally {
      if (showLoading) setLoading(false)
    }
  }, [currentEmpNo])

  // 선택한 채팅방의 최신 메시지 30개를 조회하고 읽음 처리한다.
  const loadMessages = useCallback(async roomId => {
    const normalizedRoomId = normalizeRoomId(roomId)
    if (!normalizedRoomId) return

    try {
      const data = await getChatMessages(normalizedRoomId, 0, 30)
      setMessagesByRoom(prev => ({
        ...prev,
        [normalizedRoomId]: mergeMessages(data),
      }))
      setMessagePageByRoom(prev => ({ ...prev, [normalizedRoomId]: 0 }))
      setHasOlderMessagesByRoom(prev => ({ ...prev, [normalizedRoomId]: data.length === 30 }))
      await markChatRoomAsRead(normalizedRoomId)
      loadRooms()
    } catch (err) {
      console.error('채팅 메시지 조회 실패', err)
      setError(getChatRequestErrorMessage(err))
    }
  }, [loadRooms])

  // 메시지 목록 위쪽의 "이전 메시지" 버튼에서 다음 과거 페이지를 불러온다.
  const loadOlderMessages = async roomId => {
    const normalizedRoomId = normalizeRoomId(roomId)
    if (!normalizedRoomId || loadingOlderRoomIds.includes(normalizedRoomId)) return

    const nextPage = (messagePageByRoom[normalizedRoomId] || 0) + 1
    setLoadingOlderRoomIds(prev => [...prev, normalizedRoomId])

    try {
      const data = await getChatMessages(normalizedRoomId, nextPage, 30)
      setMessagesByRoom(prev => ({
        ...prev,
        [normalizedRoomId]: mergeMessages([
          ...(prev[normalizedRoomId] || []),
          ...data,
        ]),
      }))
      setMessagePageByRoom(prev => ({ ...prev, [normalizedRoomId]: nextPage }))
      setHasOlderMessagesByRoom(prev => ({ ...prev, [normalizedRoomId]: data.length === 30 }))
    } catch (err) {
      console.error('이전 채팅 메시지 조회 실패', err)
      setError(getChatRequestErrorMessage(err))
    } finally {
      setLoadingOlderRoomIds(prev => prev.filter(id => id !== normalizedRoomId))
    }
  }

  // 방 이름, 멤버 목록, 직급별 프로필 색상에 필요한 참여자 정보를 조회한다.
  const loadRoomMembers = useCallback(async roomId => {
    const normalizedRoomId = normalizeRoomId(roomId)
    if (!normalizedRoomId) return []

    try {
      const members = await getChatRoomMembers(normalizedRoomId)
      setRoomMembersByRoom(prev => ({ ...prev, [normalizedRoomId]: members }))
      return members
    } catch (err) {
      console.error('채팅방 멤버 조회 실패', err)
      setError(getChatRequestErrorMessage(err))
      return roomMembersByRoom[normalizedRoomId] || []
    }
  }, [roomMembersByRoom])

  // 채팅방별 STOMP 토픽을 한 번만 구독하고 새 메시지를 화면과 토스트에 반영한다.
  const subscribeRoom = useCallback(roomId => {
    const normalizedRoomId = normalizeRoomId(roomId)
    if (!normalizedRoomId || subscribedRoomsRef.current.has(normalizedRoomId)) return

    const client = stompClientRef.current
    if (!client?.connected) return

    const subscription = client.subscribe(`/topic/room.${normalizedRoomId}`, messageFrame => {
      try {
        const payload = JSON.parse(messageFrame.body)
        const message = normalizeMessage({ ...payload, roomId: normalizedRoomId })

        setMessagesByRoom(prev => {
          const current = prev[normalizedRoomId] || []
          if (current.some(item => isSameMessage(item, message))) return prev
          return { ...prev, [normalizedRoomId]: [...current, message] }
        })

        const isRoomVisible = isWindowOpenRef.current
          && openRoomIdsRef.current.includes(normalizedRoomId)
        if (isRoomVisible) {
          markChatRoomAsRead(normalizedRoomId).catch(() => {})
        }

        if (
          message.senderEmpNo !== currentEmpNo
          && message.messageType !== 'SYSTEM'
          && !isRoomVisible
        ) {
          const room = roomsRef.current.find(
            item => normalizeRoomId(item.roomId) === normalizedRoomId
          ) || {
            roomId: normalizedRoomId,
            name: message.senderName || '채팅방',
            members: [],
          }
          const notificationMessage = message.fileUrl
            ? `${message.fileName || '파일'}을 보냈습니다.`
            : message.content || '새 메시지가 도착했습니다.'

          window.dispatchEvent(new CustomEvent('ang:toast', {
            detail: {
              type: 'chat',
              title: room.name || message.senderName || '채팅',
              message: notificationMessage,
              avatar: message.senderName?.[0] || room.name?.[0] || '채',
              duration: 5000,
              onClick: () => {
                onOpenChatWindow?.()
                openInvitedRoomRef.current?.(room)
              },
            },
          }))
        }

        loadRooms()
      } catch (err) {
        console.error('채팅 메시지 수신 실패', err)
        loadRooms()
      }
    }, { id: `room-${normalizedRoomId}` })

    subscribedRoomsRef.current.set(normalizedRoomId, subscription)
  }, [currentEmpNo, loadRooms, onOpenChatWindow])

  // SockJS 연결 위에 STOMP 클라이언트를 생성하고 개인 알림/초대 큐를 구독한다.
  const connectStompSocket = useCallback(async () => {
    if (stompClientRef.current?.active) return

    const token = sessionStorage.getItem('token')
    if (!token) {
      setSocketStatus('disconnected')
      return
    }

    const socketUrl = getSockJsHttpBases()[0]

    try {
      if (typeof globalThis !== 'undefined' && !globalThis.global) {
        globalThis.global = globalThis
      }

      const [{ Client }, sockJsModule] = await Promise.all([
        import('@stomp/stompjs'),
        import('sockjs-client'),
      ])
      const SockJS = sockJsModule.default || sockJsModule.SockJS || sockJsModule

      const client = new Client({
        connectHeaders: { Authorization: `Bearer ${token}` },
        reconnectDelay: 3000,
        heartbeatIncoming: 10000,
        heartbeatOutgoing: 10000,
        webSocketFactory: () => new SockJS(socketUrl),
        onConnect: () => {
          subscribedRoomsRef.current.clear()
          setSocketStatus('connected')
          setError('')

          client.subscribe('/user/queue/notification', frame => {
            try {
              const notification = JSON.parse(frame.body)
              onNotificationRef.current?.(notification)
            } catch (err) {
              console.error('알림 수신 실패', err)
            }
          }, { id: 'app-notification' })

          client.subscribe('/user/queue/invite', messageFrame => {
            try {
              const payload = JSON.parse(messageFrame.body)
              const invitedRoom = normalizeChatRooms([payload], currentEmpNo)[0]

              if (!invitedRoom) {
                loadRooms()
                return
              }

              setRooms(prev => normalizeChatRooms([...prev, invitedRoom], currentEmpNo))
              if (Array.isArray(invitedRoom.members)) {
                setRoomMembersByRoom(prev => ({
                  ...prev,
                  [normalizeRoomId(invitedRoom.roomId)]: invitedRoom.members,
                }))
              }

              openInvitedRoomRef.current?.(invitedRoom)
              loadRooms()
            } catch (err) {
              console.error('채팅방 초대 이벤트 처리 실패', err)
              loadRooms()
            }
          }, { id: 'chat-invite' })

          roomsRef.current.forEach(room => subscribeRoom(room.roomId))
        },
        onStompError: frame => {
          console.error('채팅 STOMP 오류', frame.headers?.message, frame.body)
          setSocketStatus('error')
          setError(CHAT_SOCKET_ERROR_MESSAGE)
        },
        onWebSocketError: event => {
          console.error(`채팅 웹소켓 연결 실패: ${socketUrl}`, event)
          setSocketStatus('error')
          setError(CHAT_SOCKET_ERROR_MESSAGE)
        },
        onWebSocketClose: () => {
          subscribedRoomsRef.current.clear()
          setSocketStatus(stompClientRef.current?.active ? 'connecting' : 'disconnected')
        },
      })

      stompClientRef.current = client
      setSocketStatus('connecting')
      client.activate()
    } catch (err) {
      console.error(`채팅 웹소켓 초기화 실패: ${socketUrl}`, err)
      setSocketStatus('error')
      setError(CHAT_SOCKET_ERROR_MESSAGE)
    }
  }, [currentEmpNo, loadRooms, subscribeRoom])

  // 컴포넌트가 열릴 때 REST 목록 조회와 WebSocket 연결을 동시에 시작한다.
  useEffect(() => {
    const subscriptions = subscribedRoomsRef.current

    const initializeChat = async () => {
      await Promise.all([
        loadRooms({ showLoading: true }),
        connectStompSocket(),
      ])
    }

    initializeChat()

    return () => {
      stompClientRef.current?.deactivate()
      stompClientRef.current = null
      subscriptions.clear()
    }
  }, [connectStompSocket, loadRooms])

  // F5 이후에도 열어둔 개별 채팅방을 복원할 수 있도록 방 ID를 세션에 저장한다.
  useEffect(() => {
    openRoomIdsRef.current = openRoomIds
    session.setChatOpenRoomIds(openRoomIds)
  }, [openRoomIds])

  useEffect(() => {
    roomsRef.current = rooms
  }, [rooms])

  useEffect(() => {
    isWindowOpenRef.current = isWindowOpen
  }, [isWindowOpen])

  useEffect(() => {
    if (socketStatus !== 'connected') return
    rooms.forEach(room => subscribeRoom(room.roomId))
  }, [rooms, socketStatus, subscribeRoom])

  const filteredRooms = rooms

  // 채팅방을 클릭하면 팝업을 열고 멤버, 메시지, 실시간 구독을 준비한다.
  const openRoom = useCallback(async room => {
    const roomId = normalizeRoomId(room.roomId ?? room)
    if (!roomId) {
      setError('채팅방 정보를 확인하지 못했습니다.')
      return
    }

    setOpenRoomIds(prev => (prev.includes(roomId) ? prev : [...prev, roomId]))
    subscribeRoom(roomId)
    loadRoomMembers(roomId)

    if (!messagesByRoom[roomId]?.length) {
      await loadMessages(roomId)
    } else {
      loadMessages(roomId).catch(() => {})
    }
  }, [loadMessages, loadRoomMembers, messagesByRoom, subscribeRoom])

  useEffect(() => {
    openInvitedRoomRef.current = openRoom
  }, [openRoom])

  // 새로고침 전에 열려 있던 방은 목록 조회가 끝난 뒤 메시지와 멤버를 다시 불러온다.
  useEffect(() => {
    if (rooms.length === 0 || restoredOpenRoomIdsRef.current.size === 0) return

    restoredOpenRoomIdsRef.current.forEach(roomId => {
      const roomExists = rooms.some(room => normalizeRoomId(room.roomId) === roomId)
      if (!roomExists || hydratedOpenRoomIdsRef.current.has(roomId)) return

      hydratedOpenRoomIdsRef.current.add(roomId)
      subscribeRoom(roomId)
      loadRoomMembers(roomId)
      loadMessages(roomId)
    })
  }, [loadMessages, loadRoomMembers, rooms, subscribeRoom])

  // 조직도에서 채팅 버튼을 누르면 기존 1:1 방을 찾거나 새 방을 만든 뒤 바로 연다.
  useEffect(() => {
    const requestId = contactRequest?.requestId
    const contact = contactRequest?.contact
    const recipientEmpNo = contact?.empNo ?? contact?.employeeNo ?? contact?.userEmpNo

    if (!requestId || processedContactRequestRef.current === requestId) return
    processedContactRequestRef.current = requestId

    const startPrivateChat = async () => {
      if (!recipientEmpNo) {
        setError('채팅 상대의 사번을 확인할 수 없습니다.')
        onContactRequestHandled?.()
        return
      }

      if (recipientEmpNo === currentEmpNo) {
        setError('본인과의 1:1 채팅은 시작할 수 없습니다.')
        onContactRequestHandled?.()
        return
      }

      try {
        const currentRooms = await loadRooms()
        const existingRoom = currentRooms.find(room => (
          room.type === 'PRIVATE'
          && room.members?.some(member => member.empNo === recipientEmpNo)
        ))

        if (existingRoom) {
          await openRoom(existingRoom)
          return
        }

        const roomId = await createPrivateChatRoom(recipientEmpNo)
        await loadRooms()
        await openRoom({
          roomId,
          name: contact?.name || recipientEmpNo,
          type: 'PRIVATE',
          members: [contact],
        })
      } catch (err) {
        console.error('조직도 1:1 채팅 시작 실패', err)
        setError(getChatRequestErrorMessage(err))
      } finally {
        onContactRequestHandled?.()
      }
    }

    startPrivateChat()
  }, [
    contactRequest,
    currentEmpNo,
    loadRooms,
    onContactRequestHandled,
    openRoom,
  ])

  // 창닫기는 방을 나가는 것이 아니라 화면에서 해당 팝업만 닫는다.
  const closeRoom = roomId => {
    const normalizedRoomId = normalizeRoomId(roomId)
    if (!normalizedRoomId) return
    setOpenRoomIds(prev => prev.filter(id => id !== normalizedRoomId))
  }

  // 서로 다른 사용자 API 응답을 채팅 멤버 선택창에서 쓰는 공통 구조로 바꾼다.
  const normalizeCandidate = useCallback(candidate => {
    const primaryDepartment = candidate.departments?.[0] || {}
    return {
      empNo: candidate.empNo || candidate.employeeNo || candidate.username || candidate.userEmpNo,
      name: candidate.name || candidate.userName || candidate.employeeName || candidate.empNo || candidate.employeeNo,
      department: candidate.department
        || candidate.dept
        || candidate.departmentName
        || primaryDepartment.departmentName
        || primaryDepartment.name
        || '',
      position: candidate.position
        || candidate.rank
        || candidate.roleName
        || primaryDepartment.position
        || primaryDepartment.positionName
        || '',
      roleLevel: Number(candidate.roleLevel ?? candidate.role?.roleLevel ?? 0),
    }
  }, [])

  // 초대 가능한 활성 사용자를 조회하고 본인과 최고관리자를 목록에서 제외한다.
  const loadMemberCandidates = useCallback(async ({ silent = false } = {}) => {
    try {
      const data = await getChatMemberCandidates()
      const candidates = data
        .map(normalizeCandidate)
        .filter(candidate => (
          candidate.empNo
          && candidate.empNo !== currentEmpNo
          && candidate.roleLevel < 100
        ))
      setMemberCandidates(candidates)
    } catch (err) {
      console.error('채팅 인원 목록 조회 실패', err)
      if (!silent) setError(getChatRequestErrorMessage(err))
    }
  }, [currentEmpNo, normalizeCandidate])

  useEffect(() => {
    const initializeMemberCandidates = async () => {
      await loadMemberCandidates({ silent: true })
    }

    initializeMemberCandidates()
  }, [loadMemberCandidates])

  const closeMemberModal = () => {
    setIsCreateModalOpen(false)
    setInviteRoomId(null)
    setMemberInput('')
    setMemberSearch('')
    setSelectedMemberEmpNos([])
    setModalRoomName('')
  }

  const openCreateMemberModal = () => {
    setInviteRoomId(null)
    setMemberInput('')
    setMemberSearch('')
    setSelectedMemberEmpNos([])
    setModalRoomName('')
    setIsCreateModalOpen(true)
    loadMemberCandidates()
  }

  const openInviteMemberModal = async roomId => {
    const normalizedRoomId = normalizeRoomId(roomId)
    if (!normalizedRoomId) return

    setInviteRoomId(normalizedRoomId)
    setMemberInput('')
    setMemberSearch('')
    setSelectedMemberEmpNos([])
    setModalRoomName('')
    setIsCreateModalOpen(true)
    await Promise.all([
      loadMemberCandidates(),
      loadRoomMembers(normalizedRoomId),
    ])
  }

  const toggleMemberSelection = empNo => {
    setSelectedMemberEmpNos(prev => (
      prev.includes(empNo)
        ? prev.filter(item => item !== empNo)
        : [...prev, empNo]
    ))
  }

  const getInputEmpNos = () => {
    const typedEmpNos = memberInput
      .split(/[,\s]+/)
      .map(value => value.trim())
      .filter(Boolean)

    return Array.from(new Set([...selectedMemberEmpNos, ...typedEmpNos]))
  }

  const inviteRoom = rooms.find(room => normalizeRoomId(room.roomId) === normalizeRoomId(inviteRoomId))

  // 선택 인원이 1명이면 1:1 방, 여러 명이면 그룹 방을 만들며 기존 방에서는 멤버를 초대한다.
  const submitMemberModal = async event => {
    event.preventDefault()
    const empNos = getInputEmpNos()
    if (empNos.length === 0) return

    try {
      if (inviteRoomId) {
        await inviteChatMembers(inviteRoomId, empNos, modalRoomName)
        await loadRooms()
        await loadRoomMembers(inviteRoomId)
        await loadMessages(inviteRoomId)
        closeMemberModal()
        return
      }

      if (empNos.length === 1) {
        const roomId = await createPrivateChatRoom(empNos[0])
        await loadRooms()
        await openRoom({ roomId, name: empNos[0], type: 'PRIVATE', members: [] })
        closeMemberModal()
        return
      }

      const selectedNames = empNos.map(empNo => (
        memberCandidates.find(candidate => candidate.empNo === empNo)?.name || empNo
      ))
      const roomName = modalRoomName.trim()
        || [currentUser?.name, ...selectedNames].filter(Boolean).join(', ')
      const roomId = await createGroupChatRoom({ name: roomName, memberEmpNos: empNos })
      await loadRooms()
      await openRoom({ roomId, name: roomName, type: 'GROUP', members: [] })
      closeMemberModal()
    } catch (err) {
      console.error(inviteRoomId ? '채팅방 인원 추가 실패' : '채팅방 생성 실패', err)
      setError(getChatRequestErrorMessage(err))
    }
  }

  // 방 이름 변경 API를 호출한 뒤 목록의 이름도 즉시 갱신한다.
  const renameRoom = async room => {
    const roomId = normalizeRoomId(room.roomId)
    if (!roomId) return

    const name = window.prompt(
      '채팅방 이름을 입력하세요. 비워두면 기본 이름으로 돌아갑니다.',
      room.originalName || room.name || ''
    )
    if (name === null) return

    try {
      await updateChatRoomName(roomId, name)
      const nextName = name.trim()
      setRooms(prev => prev.map(item => (
        normalizeRoomId(item.roomId) === roomId
          ? { ...item, name: nextName || getRoomDisplayName({ ...item, name: '' }, currentEmpNo) }
          : item
      )))
      await loadRooms()
    } catch (err) {
      console.error('채팅방 이름 변경 실패', err)
      setError(getChatRequestErrorMessage(err))
    }
  }

  // 메시지는 REST가 아니라 STOMP의 /app/chat.send 경로로 전송한다.
  const sendMessage = (roomId, payload) => {
    const client = stompClientRef.current
    const sent = Boolean(client?.connected)
    const normalizedRoomId = normalizeRoomId(roomId)
    const isActiveRoom = rooms.some(room => normalizeRoomId(room.roomId) === normalizedRoomId)
    const isLeavingRoom = leavingRoomIds.includes(normalizedRoomId)

    if (!normalizedRoomId || !isActiveRoom || isLeavingRoom) {
      setError('채팅방 정보를 확인하지 못했습니다. 채팅방을 다시 열어주세요.')
      return
    }

    if (sent) {
      try {
        client.publish({
          destination: '/app/chat.send',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ roomId: normalizedRoomId, ...payload }),
        })
      } catch (err) {
        console.error('채팅 메시지 발송 실패', err)
        setError('메시지를 보내지 못했습니다. STOMP 전송 경로와 백엔드 메시지 수신 로그를 확인해주세요.')
      }
    }

    if (!sent) setError('실시간 연결이 아직 준비되지 않았습니다.')
  }

  // 파일을 먼저 REST API로 업로드한 뒤 반환된 파일 정보를 채팅 메시지로 전송한다.
  const uploadFile = async (roomId, file) => {
    const normalizedRoomId = normalizeRoomId(roomId)
    if (!normalizedRoomId || uploadingRoomIds.includes(normalizedRoomId)) return

    setUploadingRoomIds(prev => [...prev, normalizedRoomId])
    try {
      const uploaded = await uploadChatFile(normalizedRoomId, file)
      if (!uploaded?.fileUrl) {
        throw new Error('파일 업로드 응답에 fileUrl이 없습니다.')
      }
      sendMessage(normalizedRoomId, {
        content: uploaded.fileName || file.name,
        fileUrl: uploaded.fileUrl,
        fileName: uploaded.fileName || file.name,
      })
    } catch (err) {
      console.error('채팅 파일 업로드 실패', err)
      setError(getChatRequestErrorMessage(err))
    } finally {
      setUploadingRoomIds(prev => prev.filter(id => id !== normalizedRoomId))
    }
  }

  // 서버에서 파일 Blob을 받아 임시 링크를 만들어 브라우저 다운로드를 실행한다.
  const downloadFile = async (fileUrl, fileName) => {
    if (!fileUrl) {
      setError('다운로드할 파일 정보가 없습니다.')
      return
    }

    try {
      const response = await downloadChatFile(fileUrl)
      const blobUrl = window.URL.createObjectURL(response.data)
      const anchor = document.createElement('a')
      anchor.href = blobUrl
      anchor.download = fileName || fileUrl?.split('/').pop() || 'download'
      document.body.appendChild(anchor)
      anchor.click()
      anchor.remove()
      window.URL.revokeObjectURL(blobUrl)
    } catch (err) {
      console.error('채팅 파일 다운로드 실패', err)
      setError(getChatRequestErrorMessage(err))
    }
  }

  // 방 나가기는 서버 참여 상태를 변경하고 구독, 메시지, 멤버 캐시까지 정리한다.
  const leaveRoom = async roomId => {
    if (!window.confirm('채팅방에서 나가시겠습니까?')) return

    const normalizedRoomId = normalizeRoomId(roomId)
    if (!normalizedRoomId) return
    setLeavingRoomIds(prev => (prev.includes(normalizedRoomId) ? prev : [...prev, normalizedRoomId]))

    try {
      await leaveChatRoom(normalizedRoomId)
      subscribedRoomsRef.current.get(normalizedRoomId)?.unsubscribe()
      subscribedRoomsRef.current.delete(normalizedRoomId)
      closeRoom(normalizedRoomId)
      setRooms(prev => prev.filter(room => normalizeRoomId(room.roomId) !== normalizedRoomId))
      setMessagesByRoom(prev => {
        const next = { ...prev }
        delete next[normalizedRoomId]
        return next
      })
      setMessagePageByRoom(prev => {
        const next = { ...prev }
        delete next[normalizedRoomId]
        return next
      })
      setHasOlderMessagesByRoom(prev => {
        const next = { ...prev }
        delete next[normalizedRoomId]
        return next
      })
      setRoomMembersByRoom(prev => {
        const next = { ...prev }
        delete next[normalizedRoomId]
        return next
      })
      await loadRooms()
    } catch (err) {
      console.error('채팅방 나가기 실패', err)
      setError(getChatRequestErrorMessage(err))
    } finally {
      setLeavingRoomIds(prev => prev.filter(id => id !== normalizedRoomId))
    }
  }

  const currentRoomMemberEmpNos = new Set(
    (roomMembersByRoom[normalizeRoomId(inviteRoomId)] || []).map(member => member.empNo)
  )

  const filteredMemberCandidates = memberCandidates.filter(candidate => {
    if (inviteRoomId && currentRoomMemberEmpNos.has(candidate.empNo)) return false
    const keyword = memberSearch.trim().toLowerCase()
    if (!keyword) return true

    return candidate.name?.toLowerCase().includes(keyword)
      || candidate.empNo?.toLowerCase().includes(keyword)
      || candidate.department?.toLowerCase().includes(keyword)
      || candidate.position?.toLowerCase().includes(keyword)
  })

  const allVisibleMembersSelected = filteredMemberCandidates.length > 0
    && filteredMemberCandidates.every(candidate => selectedMemberEmpNos.includes(candidate.empNo))

  const toggleAllVisibleMembers = () => {
    const visibleEmpNos = filteredMemberCandidates.map(candidate => candidate.empNo)
    setSelectedMemberEmpNos(prev => (
      allVisibleMembersSelected
        ? prev.filter(empNo => !visibleEmpNos.includes(empNo))
        : Array.from(new Set([...prev, ...visibleEmpNos]))
    ))
  }

  const selectedMemberCandidates = selectedMemberEmpNos
    .map(empNo => memberCandidates.find(candidate => candidate.empNo === empNo) || { empNo, name: empNo })

  const getRoomLastMessage = room => {
    const roomId = normalizeRoomId(room.roomId)
    const messages = messagesByRoom[roomId] || []
    return messages[messages.length - 1] || null
  }

  const openRooms = openRoomIds
    .map(roomId => {
      const normalizedRoomId = normalizeRoomId(roomId)
      return rooms.find(room => normalizeRoomId(room.roomId) === normalizedRoomId)
        || { roomId: normalizedRoomId, name: '채팅방', members: [] }
    })
    .filter(room => normalizeRoomId(room.roomId))
    .slice(-4)

  // 채팅 목록 창의 제목 영역을 드래그하면 브라우저 화면 안에서 위치를 이동한다.
  const startWindowDrag = useCallback(event => {
    if (
      !windowMode
      || isWindowPositionLocked
      || event.button !== 0
      || event.target.closest('button')
    ) return

    event.preventDefault()
    const startX = event.clientX
    const startY = event.clientY
    const startPosition = { ...windowPosition }
    const rect = chatWindowRef.current?.getBoundingClientRect()
    const width = rect?.width || 400
    const height = rect?.height || 630

    const handleMouseMove = moveEvent => {
      const nextX = startPosition.x + moveEvent.clientX - startX
      const nextY = startPosition.y + moveEvent.clientY - startY

      setWindowPosition({
        x: clamp(nextX, 8, window.innerWidth - width - 8),
        y: clamp(nextY, 8, window.innerHeight - Math.min(height, window.innerHeight - 16) - 8),
      })
    }

    const handleMouseUp = () => {
      window.removeEventListener('mousemove', handleMouseMove)
      window.removeEventListener('mouseup', handleMouseUp)
    }

    window.addEventListener('mousemove', handleMouseMove)
    window.addEventListener('mouseup', handleMouseUp)
  }, [isWindowPositionLocked, windowMode, windowPosition])

  // 채팅 목록 창의 변과 모서리를 드래그해 너비와 높이를 조절한다.
  const startWindowResize = useCallback((event, direction) => {
    if (!windowMode || event.button !== 0) return

    event.preventDefault()
    event.stopPropagation()

    const startX = event.clientX
    const startY = event.clientY
    const startWidth = windowSize.width
    const startHeight = windowSize.height
    const startLeft = windowPosition.x
    const startTop = windowPosition.y

    const handleMouseMove = moveEvent => {
      const deltaX = moveEvent.clientX - startX
      const deltaY = moveEvent.clientY - startY
      let nextWidth = startWidth
      let nextHeight = startHeight
      let nextLeft = startLeft
      let nextTop = startTop

      if (direction.includes('right')) {
        nextWidth = clamp(startWidth + deltaX, 340, window.innerWidth - startLeft - 8)
      }

      if (direction.includes('left')) {
        nextWidth = clamp(startWidth - deltaX, 340, startWidth + startLeft - 8)
        nextLeft = startLeft + startWidth - nextWidth
      }

      if (direction.includes('bottom')) {
        nextHeight = clamp(startHeight + deltaY, 420, window.innerHeight - startTop - 8)
      }

      if (direction.includes('top')) {
        nextHeight = clamp(startHeight - deltaY, 420, startHeight + startTop - 8)
        nextTop = startTop + startHeight - nextHeight
      }

      setWindowSize({ width: nextWidth, height: nextHeight })
      setWindowPosition({ x: nextLeft, y: nextTop })
    }

    const handleMouseUp = () => {
      window.removeEventListener('mousemove', handleMouseMove)
      window.removeEventListener('mouseup', handleMouseUp)
    }

    window.addEventListener('mousemove', handleMouseMove)
    window.addEventListener('mouseup', handleMouseUp)
  }, [windowMode, windowPosition, windowSize])

  // 채팅 목록, 멤버 선택 모달, 열려 있는 개별 채팅방 팝업을 한 화면에 렌더링한다.
  return (
    <div
      ref={chatWindowRef}
      className={`${windowMode ? 'chat-window-mode' : 'page-content'} ${isWindowPositionLocked ? 'position-locked' : ''} chat-page`}
      style={windowMode ? {
        left: windowPosition.x,
        top: windowPosition.y,
        right: 'auto',
        width: windowSize.width,
        height: windowSize.height,
        display: isWindowOpen ? undefined : 'none',
      } : undefined}
    >
      {windowMode ? (
        <div className="chat-window-titlebar" onMouseDown={startWindowDrag}>
          <div className="chat-window-brand">
            ANG
          </div>
          <strong>채팅</strong>
          <div className="chat-window-controls">
            <button
              type="button"
              onClick={() => setIsWindowPositionLocked(prev => !prev)}
              title={isWindowPositionLocked ? '채팅 창 고정 해제' : '채팅 창 위치 고정'}
              className={isWindowPositionLocked ? 'active' : ''}
            >
              {isWindowPositionLocked ? <FiLock /> : <FiUnlock />}
            </button>
            <button type="button" onClick={loadRooms} title="새로고침">
              <FiRefreshCw />
            </button>
            <button type="button" onClick={onCloseChatWindow} title="닫기">
              <FiX />
            </button>
          </div>
        </div>
      ) : (
        <div className="chat-page-header">
          <div>
            <span className="section-label">CHAT</span>
            <h1>채팅</h1>
            <p>백엔드 채팅 API와 연결된 채팅방 목록입니다.</p>
          </div>
          <button type="button" className="chat-refresh-button" onClick={loadRooms}>
            <FiRefreshCw />
            새로고침
          </button>
        </div>
      )}

      {error && (
        <div className="chat-error">
          {error}
          <button type="button" onClick={() => setError('')}>
            <FiX />
          </button>
        </div>
      )}

      {isCreateModalOpen && (
        <div className="chat-member-modal-backdrop" onMouseDown={closeMemberModal}>
          <form className="chat-member-modal" onSubmit={submitMemberModal} onMouseDown={event => event.stopPropagation()}>
            <div className="chat-member-modal-header">
              <strong>{inviteRoomId ? '인원 추가' : '새 채팅'}</strong>
              <button type="button" onClick={closeMemberModal}>
                <FiX />
              </button>
            </div>
            {(!inviteRoomId || inviteRoom?.type === 'PRIVATE') && (
              <input
                value={modalRoomName}
                onChange={event => setModalRoomName(event.target.value)}
                placeholder={inviteRoomId ? '전환할 그룹 채팅방 이름 (선택)' : '그룹 채팅방 이름 (선택)'}
              />
            )}
            <div className="chat-member-search">
              <FiSearch />
              <input
                value={memberSearch}
                onChange={event => setMemberSearch(event.target.value)}
                placeholder="이름, 사번, 부서 검색"
                autoFocus
              />
            </div>
            <button
              type="button"
              className="chat-member-select-all"
              onClick={toggleAllVisibleMembers}
              disabled={filteredMemberCandidates.length === 0}
            >
              {allVisibleMembersSelected ? '전체 선택 해제' : `전체 선택 (${filteredMemberCandidates.length}명)`}
            </button>
            {selectedMemberCandidates.length > 0 && (
              <div className="chat-selected-members">
                {selectedMemberCandidates.map(member => (
                  <button
                    type="button"
                    key={member.empNo}
                    onClick={() => toggleMemberSelection(member.empNo)}
                  >
                    {member.name}
                    <span>×</span>
                  </button>
                ))}
              </div>
            )}
            <div className="chat-member-list">
              {filteredMemberCandidates.length === 0 ? (
                <div className="chat-member-empty">선택할 인원이 없습니다.</div>
              ) : (
                filteredMemberCandidates.map(member => (
                  <button
                    type="button"
                    className={`chat-member-item ${selectedMemberEmpNos.includes(member.empNo) ? 'selected' : ''}`}
                    key={member.empNo}
                    onClick={() => toggleMemberSelection(member.empNo)}
                  >
                    <span className={`chat-member-avatar ${getPositionAvatarClass(member.position)}`}>
                      {member.name?.[0] || member.empNo?.[0] || '?'}
                    </span>
                    <span className="chat-member-info">
                      <strong>{member.name}</strong>
                      <small>{member.empNo}{member.department ? ` · ${member.department}` : ''}{member.position ? ` · ${member.position}` : ''}</small>
                    </span>
                  </button>
                ))
              )}
            </div>
            <input
              value={memberInput}
              onChange={event => setMemberInput(event.target.value)}
              placeholder="목록에 없으면 사번 직접 입력"
            />
            <p>
              선택 1명은 1:1 채팅, 여러 명은 그룹 채팅으로 생성됩니다.
            </p>
            <button type="submit" className="chat-member-submit-button">
              {inviteRoomId ? '추가하기' : '채팅 시작'}
            </button>
          </form>
        </div>
      )}

      <div className="chat-shell">
        <main className="chat-room-panel">
          <div className="chat-room-panel-header">
            <strong>채팅방</strong>
            <div className="chat-room-header-actions">
              <span className={`chat-status ${socketStatus}`}>
                {socketStatus === 'connected' ? '실시간 연결됨' : socketStatus === 'error' ? '실시간 연결 실패' : '연결 준비 중'}
              </span>
              <button type="button" className="chat-new-room-button" onClick={openCreateMemberModal}>
                <FiPlus />
              </button>
            </div>
          </div>

          {loading ? (
            <div className="chat-room-skeleton">
              <span />
              <span />
              <span />
            </div>
          ) : filteredRooms.length === 0 ? (
            <div className="chat-empty">
              <FiMessageCircle />
              <p>표시할 채팅방이 없습니다.</p>
              <span>사번으로 1:1 채팅방을 만들어보세요.</span>
            </div>
          ) : (
            <div className="chat-room-list">
              {filteredRooms.map(room => {
                const lastMessage = getRoomLastMessage(room)
                const preview = lastMessage?.content || room.lastMessageContent || '새 대화를 시작해보세요.'
                const previewTime = lastMessage?.sentAt || room.lastMessageAt
                const otherMember = room.type === 'PRIVATE'
                  ? room.members?.find(member => member.empNo !== currentEmpNo)
                  : null
                const otherMemberPosition = memberCandidates.find(
                  candidate => candidate.empNo === otherMember?.empNo
                )?.position || otherMember?.position
                const avatarPositionClass = room.type === 'PRIVATE'
                  ? getPositionAvatarClass(otherMemberPosition)
                  : ''
                const groupAvatarBackground = room.type === 'GROUP'
                  ? getGroupAvatarBackground(room.members, memberCandidates, currentUser)
                  : undefined

                return (
                  <button
                    type="button"
                    className={`chat-room-item ${openRoomIds.includes(normalizeRoomId(room.roomId)) ? 'active' : ''}`}
                    key={room.roomId}
                    onClick={() => openRoom(room)}
                  >
                    <span
                      className={`chat-room-avatar ${avatarPositionClass} ${room.type === 'GROUP' ? 'group' : ''}`}
                      style={groupAvatarBackground ? { background: groupAvatarBackground } : undefined}
                    >
                      {room.name?.[0] || '채'}
                    </span>
                    <span className="chat-room-main">
                      <strong>{room.name || '채팅방'}</strong>
                      <small>{preview}</small>
                    </span>
                    <span className="chat-room-meta">
                      <time>{formatChatTime(previewTime)}</time>
                      {room.unreadCount > 0 && <em>{room.unreadCount}</em>}
                    </span>
                  </button>
                )
              })}
            </div>
          )}
        </main>
      </div>

      {windowMode && (
        <>
          <span className="chat-window-resize-handle top" onMouseDown={event => startWindowResize(event, 'top')} />
          <span className="chat-window-resize-handle left" onMouseDown={event => startWindowResize(event, 'left')} />
          <span className="chat-window-resize-handle right" onMouseDown={event => startWindowResize(event, 'right')} />
          <span className="chat-window-resize-handle bottom" onMouseDown={event => startWindowResize(event, 'bottom')} />
          <span className="chat-window-resize-handle corner top-left" onMouseDown={event => startWindowResize(event, 'top-left')} />
          <span className="chat-window-resize-handle corner top-right" onMouseDown={event => startWindowResize(event, 'top-right')} />
          <span className="chat-window-resize-handle corner bottom-left" onMouseDown={event => startWindowResize(event, 'bottom-left')} />
          <span className="chat-window-resize-handle corner bottom-right" onMouseDown={event => startWindowResize(event, 'bottom-right')} />
        </>
      )}

      <div className="chat-popup-layer">
        {openRooms.map((room, index) => (
          <ChatRoomWindow
            key={room.roomId}
            room={room}
            index={index}
            messages={messagesByRoom[normalizeRoomId(room.roomId)] || []}
            members={(roomMembersByRoom[normalizeRoomId(room.roomId)] || room.members || []).map(member => ({
              ...member,
              position: member.position
                || memberCandidates.find(candidate => candidate.empNo === member.empNo)?.position
                || (member.empNo === currentEmpNo ? currentUser?.position : ''),
            }))}
            currentEmpNo={currentEmpNo}
            isConnected={socketStatus === 'connected' && !leavingRoomIds.includes(normalizeRoomId(room.roomId))}
            onClose={closeRoom}
            onLeave={leaveRoom}
            onOpenInvite={openInviteMemberModal}
            onRename={renameRoom}
            onLoadOlder={loadOlderMessages}
            onSend={sendMessage}
            onUploadFile={uploadFile}
            onDownloadFile={downloadFile}
            hasOlderMessages={Boolean(hasOlderMessagesByRoom[normalizeRoomId(room.roomId)])}
            isLoadingOlder={loadingOlderRoomIds.includes(normalizeRoomId(room.roomId))}
            isUploading={uploadingRoomIds.includes(normalizeRoomId(room.roomId))}
          />
        ))}
      </div>
    </div>
  )
}
